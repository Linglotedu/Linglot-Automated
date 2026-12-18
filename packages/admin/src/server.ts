import { createReadStream, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { isMoved, SignInLimit, signInLimitFile, type Clock } from "@linglot/core";
import { apiCheck, apiLauncher, apiStatus, type ApiReply } from "./api.js";
import { bearerOf, COOKIE_NAME, CSRF_COOKIE, csrfFor, ensureToken, hostAllowed, parseCookies, safeEqual, whoamiProof } from "./auth.js";
import type { Page, PageCtx, PageResult } from "./ctx.js";
import type { AdminDeps, AdminLog } from "./deps.js";
import { html } from "./html.js";
import { APP_JS, CSS, renderPage } from "./layout.js";
import { featuresRoutes } from "./pages/features.js";
import { maintenanceRoutes, movedPage, movedRoutes } from "./pages/maintenance.js";
import { settingsRoutes } from "./pages/settings.js";
import { statusRoutes } from "./pages/status.js";
import { zaloRoutes } from "./pages/zalo.js";
import { MAX_UPLOAD_BYTES, receiveMoveUpload } from "./upload.js";
import { resetOverride } from "./settings-audit.js";

export type StartAdminOptions = {
  /** 0 picks a free port (tests). */
  port: number;
  /** Always loopback; anything else is refused. */
  host?: "127.0.0.1";
  tokenFile: string;
  deps: AdminDeps;
  clock: Clock;
  log: AdminLog;
  /** Largest machine-move file the page accepts (default 2 GB; tests set less). */
  maxUploadBytes?: number;
  /** Free bytes on the data disk (default: statfs; tests inject). */
  freeBytes?: (dir: string) => Promise<number>;
};

export type AdminServer = {
  /** Includes `?t=<token>`: the first load signs the browser in and strips it. */
  url: string;
  port: number;
  close(): Promise<void>;
};

const ROUTES: Record<string, Page> = { ...statusRoutes, ...zaloRoutes, ...featuresRoutes, ...settingsRoutes, ...maintenanceRoutes };
const MAX_BODY = 64 * 1024;
/** The machine-move file upload: the raw file as the body, the CSRF value in a header (admin.js sends it). */
export const UPLOAD_PATH = "/bao-tri/tai-len";
const CSP = "default-src 'self'; img-src 'self' data:; script-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

const text = (res: ServerResponse, status: number, body: string, type = "text/plain; charset=utf-8", extra: Record<string, string | string[]> = {}): void => {
  res.writeHead(status, { "content-type": type, "content-length": Buffer.byteLength(body), ...extra });
  res.end(body);
};

async function readText(req: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    const b = c as Buffer;
    size += b.length;
    if (size > MAX_BODY) return undefined;
    chunks.push(b);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function readForm(req: IncomingMessage): Promise<URLSearchParams | undefined> {
  const t = await readText(req);
  return t === undefined ? undefined : new URLSearchParams(t);
}

export async function startAdmin(o: StartAdminOptions): Promise<AdminServer> {
  if (o.host !== undefined && o.host !== "127.0.0.1") throw new Error("The admin page only listens on 127.0.0.1");
  const token = ensureToken(o.tokenFile);
  const csrf = csrfFor(token);
  const csrfCookie = `${CSRF_COOKIE}=${csrf}; SameSite=Strict; Path=/`;
  let port = o.port;
  const flashes: { textVi: string; error?: boolean }[] = [];
  const { deps, clock, log } = o;
  const signIn = new SignInLimit({ file: signInLimitFile(deps.dataDir), clock });

  const sendPage = (res: ServerResponse, r: PageResult, path: string, fallbackTitle: string, reissueCsrf: boolean): void => {
    if (r.redirect) {
      res.writeHead(303, { location: r.redirect });
      res.end();
      return;
    }
    if (r.file) return sendFile(res, r.file);
    const page = renderPage({
      titleVi: r.titleVi ?? fallbackTitle,
      path,
      body: r.body ?? html``,
      flash: flashes.splice(0),
      ...(r.refresh ? { refresh: true } : {}),
    });
    text(res, r.status ?? 200, page, "text/html; charset=utf-8", reissueCsrf ? { "set-cookie": csrfCookie } : {});
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const base = `http://127.0.0.1:${port}`;
    // Built by concatenation: a target like //host/x must stay a path on this server, never a protocol-relative address.
    const target = req.url ?? "/";
    if (!target.startsWith("/")) return text(res, 400, "Yêu cầu không hợp lệ.\n");
    const url = new URL(base + target);
    const method = req.method ?? "GET";
    res.setHeader("content-security-policy", CSP);
    res.setHeader("x-frame-options", "DENY");
    res.setHeader("referrer-policy", "no-referrer");
    res.setHeader("cache-control", "no-store");
    res.setHeader("x-content-type-options", "nosniff");

    if (!hostAllowed(req.headers.host, port)) return text(res, 403, "Địa chỉ không hợp lệ.\n");

    // No token needed: proves this server holds the admin token without revealing it. The installer checks it before it
    // opens a browser at a URL that carries the token (another program could be listening on the port).
    if (url.pathname === "/api/whoami" && method === "GET") {
      const nonce = url.searchParams.get("nonce") ?? "";
      if (!/^[0-9a-f]{32,128}$/.test(nonce)) return text(res, 400, "Yêu cầu không hợp lệ.\n");
      return text(res, 200, `${whoamiProof(token, nonce)}\n`);
    }

    const isApi = url.pathname.startsWith("/api/");
    const bearer = bearerOf(req.headers.authorization);
    const cookies = parseCookies(req.headers.cookie);
    // A Bearer token is for the API (command line, launcher); pages need the browser cookie.
    const viaBearer = isApi && bearer !== undefined && safeEqual(bearer, token);
    const viaCookie = !isApi && safeEqual(cookies[COOKIE_NAME], token);
    const queryToken = url.searchParams.get("t");

    // First load: ?t=<token> on a GET signs the browser in, then the token is stripped from the address.
    if (!isApi && method === "GET" && queryToken !== null && safeEqual(queryToken, token)) {
      url.searchParams.delete("t");
      const cleaned = `/${url.pathname.replace(/^\/+/, "")}${url.search}`;
      return void (res.writeHead(303, {
        location: cleaned,
        "set-cookie": [`${COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=/`, csrfCookie],
      }), res.end());
    }
    if (!viaBearer && !viaCookie) return text(res, 401, "Cần mã truy cập. Mở Bảng điều khiển bằng biểu tượng trên màn hình nền.\n");

    // After a machine move the bot has stopped: the page only hands out the move file and can stop the service.
    const moved = isMoved(deps.dataDir);
    if (isApi) {
      if (moved) return text(res, 503, JSON.stringify({ error: "moved" }), "application/json; charset=utf-8");
      return void (await handleApi(req, res, method, url.pathname, deps, clock, log));
    }

    if (method !== "GET" && method !== "POST") return text(res, 405, "Không hỗ trợ.\n", "text/plain; charset=utf-8", { allow: "GET, POST" });

    if (method === "GET" && url.pathname === "/static/admin.css") return text(res, 200, CSS, "text/css; charset=utf-8");
    if (method === "GET" && url.pathname === "/static/admin.js") return text(res, 200, APP_JS, "text/javascript; charset=utf-8");

    if (method === "POST" && url.pathname === UPLOAD_PATH && !moved) {
      if (!safeEqual(firstHeader(req.headers["x-csrf"]), csrf) || !safeEqual(cookies[CSRF_COOKIE], csrf)) return text(res, 403, "Yêu cầu không hợp lệ (thiếu mã CSRF). Tải lại trang rồi thử lại.\n");
      const up = await receiveMoveUpload(req, { dataDir: deps.dataDir, now: clock.now(), maxBytes: o.maxUploadBytes ?? MAX_UPLOAD_BYTES, ...(o.freeBytes ? { freeBytes: o.freeBytes } : {}) });
      if (!up.ok) {
        log.warn({ status: up.status }, "machine-move upload refused");
        return text(res, up.status, `${up.messageVi}\n`);
      }
      log.info({ bytes: up.bytes }, "machine-move file uploaded");
      flashes.push({ textVi: `Đã tải tệp chuyển máy lên (${up.name}). Giờ mở “Khôi phục từ một bản sao lưu” bên dưới, chọn tệp này, nhập mật khẩu chuyển máy và gõ KHOI PHUC.` });
      return text(res, 200, "ok\n");
    }

    let page = moved ? movedRoutes[url.pathname] : ROUTES[url.pathname];
    if (moved && !page) {
      if (method === "POST") return text(res, 409, "Bot đã chuyển sang máy khác nên không làm việc này nữa. Tải lại trang.\n");
      if (!ROUTES[url.pathname]) return text(res, 404, "Không có trang này.\n");
      page = movedPage;
    }
    if (!page) return text(res, 404, "Không có trang này.\n");
    const handler = method === "POST" ? page.post?.bind(page) : page.get?.bind(page);
    if (!handler) return text(res, 405, "Không hỗ trợ.\n", "text/plain; charset=utf-8", { allow: method === "POST" ? "GET" : "POST" });

    let form = new URLSearchParams();
    if (method === "POST") {
      const body = await readForm(req);
      if (!body) return text(res, 413, "Dữ liệu gửi lên quá lớn.\n");
      form = body;
      // Double submit: the hidden field, the cookie and the server's own value must all agree.
      if (!safeEqual(form.get("_csrf") ?? undefined, csrf) || !safeEqual(cookies[CSRF_COOKIE], csrf)) return text(res, 403, "Yêu cầu không hợp lệ (thiếu mã CSRF). Tải lại trang rồi thử lại.\n");
    }
    const ctx: PageCtx = {
      deps, clock, log, csrf, query: url.searchParams, form, signIn,
      flash: (textVi, error) => void flashes.push({ textVi, ...(error ? { error } : {}) }),
    };
    sendPage(res, await handler(ctx), url.pathname, page.titleVi, method === "GET");
  };

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      log.error({ err, path: (req.url ?? "").split("?")[0] }, "admin request failed");
      if (!res.headersSent) text(res, 500, "Có lỗi trong Bảng điều khiển. Báo Tri.\n");
      else res.end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(o.port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  port = (server.address() as AddressInfo).port;
  log.info({ port }, "admin page listening");
  return {
    url: `http://127.0.0.1:${port}/?t=${token}`,
    port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

const firstHeader = (h: string | string[] | undefined): string | undefined => (Array.isArray(h) ? h[0] : h);

/** A download: the name is ours (a file we listed), ASCII, so it goes into the header as it is. */
function sendFile(res: ServerResponse, f: { path: string; name: string; type: string }): void {
  const size = statSync(f.path).size;
  res.writeHead(200, { "content-type": f.type, "content-length": size, "content-disposition": `attachment; filename="${f.name}"` });
  const stream = createReadStream(f.path);
  stream.on("error", () => res.destroy());
  stream.pipe(res);
}

async function handleApi(req: IncomingMessage, res: ServerResponse, method: string, path: string, deps: AdminDeps, clock: Clock, log: AdminLog): Promise<void> {
  const reply = (r: ApiReply): void => text(res, r.status, JSON.stringify(r.body), "application/json; charset=utf-8");
  // Tri's command line (`bot settings reset`): any stored override, whatever its edit class on the page.
  if (path === "/api/settings/reset" && method === "POST") {
    const body = await readText(req);
    if (body === undefined) return reply({ status: 413, body: { error: "too large" } });
    let o: { scope?: unknown; path?: unknown; classId?: unknown } = {};
    try {
      o = JSON.parse(body || "{}") as typeof o;
    } catch {
      return reply({ status: 400, body: { error: "bad json" } });
    }
    if (typeof o.scope !== "string" || typeof o.path !== "string") return reply({ status: 400, body: { error: "scope and path required" } });
    const r = resetOverride(deps.bot.services, clock, { scope: o.scope, path: o.path, classId: typeof o.classId === "string" ? o.classId : "", actor: "cli", reason: "bot settings reset" });
    if (r.ok) log.info({ scope: o.scope, path: o.path }, "setting reset from the command line");
    return reply(r.ok ? { status: 200, body: { ok: true, old: r.old } } : { status: 404, body: { ok: false, error: "no such override" } });
  }
  if (path === "/api/status" && method === "GET") return reply(apiStatus(deps));
  if (path === "/api/check" && method === "GET") return reply(await apiCheck(deps));
  if (path === "/api/update" && method === "POST") return reply(apiLauncher(deps, "update"));
  if (path === "/api/rollback" && method === "POST") return reply(apiLauncher(deps, "rollback"));
  return reply({ status: 404, body: { error: "not found" } });
}
