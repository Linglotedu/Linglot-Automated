import { createReadStream, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { isMoved, SignInLimit, signInLimitFile, type Clock } from "@linglot/core";
import { apiCheck, apiLauncher, apiStatus, type ApiReply } from "./api.js";
import { bearerOf, COOKIE_NAME, CSRF_COOKIE, csrfFor, ensureToken, hostAllowed, parseCookies, safeEqual, whoamiProof } from "./auth.js";
import type { Page, PageCtx, PageResult } from "./ctx.js";
import type { AdminDeps, AdminLog } from "./deps.js";
import { html } from "./html.js";
import { LANG_COOKIE, LANG_PATH, plain, say, sayRich, sayWith, uiLangOf, UI_LANGS, type T, type UiLang } from "./i18n.js";
import { APP_JS, CSS, menuPathOf, renderPage } from "./layout.js";
import { BUSY, SERVER } from "./strings.js";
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
  const flashes: { text: T; error?: boolean }[] = [];
  const { deps, clock, log } = o;
  const signIn = new SignInLimit({ file: signInLimitFile(deps.dataDir), clock });

  const sendPage = (res: ServerResponse, r: PageResult, path: string, fallbackTitle: T, reissueCsrf: boolean, lang: UiLang): void => {
    if (r.redirect) {
      res.writeHead(303, { location: r.redirect });
      res.end();
      return;
    }
    if (r.file) return sendFile(res, r.file);
    const page = renderPage({
      title: r.title ?? fallbackTitle,
      lang,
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
    // The plain-text answers use the browser's language too (its cookie; Song ngữ by default).
    const lang = uiLangOf(parseCookies(req.headers.cookie)[LANG_COOKIE]);
    const say1 = (x: T): string => `${plain(lang, x)}\n`;
    if (!target.startsWith("/")) return text(res, 400, say1(SERVER.badRequest));
    const url = new URL(base + target);
    const method = req.method ?? "GET";
    res.setHeader("content-security-policy", CSP);
    res.setHeader("x-frame-options", "DENY");
    res.setHeader("referrer-policy", "no-referrer");
    res.setHeader("cache-control", "no-store");
    res.setHeader("x-content-type-options", "nosniff");

    if (!hostAllowed(req.headers.host, port)) return text(res, 403, say1(SERVER.badHost));

    // No token needed: proves this server holds the admin token without revealing it. The installer checks it before it
    // opens a browser at a URL that carries the token (another program could be listening on the port).
    if (url.pathname === "/api/whoami" && method === "GET") {
      const nonce = url.searchParams.get("nonce") ?? "";
      if (!/^[0-9a-f]{32,128}$/.test(nonce)) return text(res, 400, say1(SERVER.badRequest));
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
    if (!viaBearer && !viaCookie) return text(res, 401, say1(SERVER.needToken));

    // After a machine move the bot has stopped: the page only hands out the move file and can stop the service.
    const moved = isMoved(deps.dataDir);
    if (isApi) {
      if (moved) return text(res, 503, JSON.stringify({ error: "moved" }), "application/json; charset=utf-8");
      return void (await handleApi(req, res, method, url.pathname, deps, clock, log));
    }

    if (method !== "GET" && method !== "POST") return text(res, 405, say1(SERVER.notSupported), "text/plain; charset=utf-8", { allow: "GET, POST" });

    // The language switch: a preference of this browser (a cookie), not a setting, so it is not audited. It goes back
    // to the page it came from (only one of the menu's pages).
    if (method === "GET" && url.pathname === LANG_PATH) {
      const want = url.searchParams.get("l") ?? "";
      const backParam = url.searchParams.get("back") ?? "/";
      const back = menuPathOf(backParam);
      if (!(UI_LANGS as readonly string[]).includes(want)) return void (res.writeHead(303, { location: back }), res.end());
      return void (res.writeHead(303, { location: back, "set-cookie": `${LANG_COOKIE}=${want}; SameSite=Strict; Path=/; Max-Age=31536000` }), res.end());
    }

    if (method === "GET" && url.pathname === "/static/admin.css") return text(res, 200, CSS, "text/css; charset=utf-8");
    if (method === "GET" && url.pathname === "/static/admin.js") return text(res, 200, APP_JS, "text/javascript; charset=utf-8");

    if (method === "POST" && url.pathname === UPLOAD_PATH && !moved) {
      if (!safeEqual(firstHeader(req.headers["x-csrf"]), csrf) || !safeEqual(cookies[CSRF_COOKIE], csrf)) return text(res, 403, say1(SERVER.noCsrf));
      const up = await receiveMoveUpload(req, { dataDir: deps.dataDir, now: clock.now(), maxBytes: o.maxUploadBytes ?? MAX_UPLOAD_BYTES, ...(o.freeBytes ? { freeBytes: o.freeBytes } : {}) });
      if (!up.ok) {
        log.warn({ status: up.status }, "machine-move upload refused");
        return text(res, up.status, say1(up.message));
      }
      log.info({ bytes: up.bytes }, "machine-move file uploaded");
      flashes.push({ text: SERVER.uploaded(up.name) });
      return text(res, 200, "ok\n");
    }

    // After a restore the bot has closed its database and the process is about to restart: say so, not the plain 500.
    const phase = deps.bot.status().phase;
    if (!moved && (phase === "stopped" || phase === "stopping")) return text(res, 503, say1(BUSY.restarting));

    let page = moved ? movedRoutes[url.pathname] : ROUTES[url.pathname];
    if (moved && !page) {
      if (method === "POST") return text(res, 409, say1(SERVER.moved));
      if (!ROUTES[url.pathname]) return text(res, 404, say1(SERVER.noPage));
      page = movedPage;
    }
    if (!page) return text(res, 404, say1(SERVER.noPage));
    const handler = method === "POST" ? page.post?.bind(page) : page.get?.bind(page);
    if (!handler) return text(res, 405, say1(SERVER.notSupported), "text/plain; charset=utf-8", { allow: method === "POST" ? "GET" : "POST" });

    let form = new URLSearchParams();
    if (method === "POST") {
      const body = await readForm(req);
      if (!body) return text(res, 413, say1(SERVER.tooLarge));
      form = body;
      // Double submit: the hidden field, the cookie and the server's own value must all agree.
      if (!safeEqual(form.get("_csrf") ?? undefined, csrf) || !safeEqual(cookies[CSRF_COOKIE], csrf)) return text(res, 403, say1(SERVER.noCsrf));
    }
    const ctx: PageCtx = {
      deps, clock, log, csrf, query: url.searchParams, form, signIn, lang,
      t: (x) => say(lang, x),
      tb: (x) => sayRich(lang, x),
      tw: (x, v) => sayWith(lang, x, v),
      p: (x) => plain(lang, x),
      flash: (msg, error) => void flashes.push({ text: msg, ...(error ? { error } : {}) }),
    };
    sendPage(res, await handler(ctx), url.pathname, page.title, method === "GET", lang);
  };

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      log.error({ err, path: (req.url ?? "").split("?")[0] }, "admin request failed");
      if (!res.headersSent) text(res, 500, `${plain(uiLangOf(parseCookies(req.headers.cookie)[LANG_COOKIE]), SERVER.failed)}\n`);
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
function sendFile(res: ServerResponse, f: NonNullable<PageResult["file"]>): void {
  let ended = false;
  const end = (complete: boolean): void => {
    if (ended) return;
    ended = true;
    f.onEnd?.(complete);
  };
  res.on("finish", () => end(true));
  res.on("close", () => end(false));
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
