import { createReadStream, statSync } from "node:fs";
import { dirname } from "node:path";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { isMoved, SettingsError, SignInLimit, signInLimitFile, type Clock } from "@linglot/core";
import { apiCheck, apiStatus, type ApiReply } from "./api.js";
import { createHmac, randomUUID } from "node:crypto";
import { bearerOf, COOKIE_NAME, CSRF_COOKIE, csrfFor, PRE_CSRF_COOKIE, ensureToken, hostAllowed, parseCookies, safeEqual, whoamiProof } from "./auth.js";
import type { Page, PageCtx, PageResult } from "./ctx.js";
import type { AdminDeps, AdminLog } from "./deps.js";
import { html } from "./html.js";
import { LANG_COOKIE, LANG_PATH, plain, say, sayRich, sayWith, uiLangOf, UI_LANGS, type T, type UiLang } from "./i18n.js";
import { APP_JS, CSS, formatVn, menuPathOf, renderPage } from "./layout.js";
import { BUSY, LOGIN, SERVER } from "./strings.js";
import { forgotBody, FORGOT_PATH, LOGIN_PATH, loginBody, LOGOUT_PATH, onlyHereBody, PASSWORD_PROBLEM, safeNext } from "./pages/login.js";
import { LoginLimit, makeSession, passwordProblem, PasswordStore, SESSION_COOKIE, SESSION_MS, sessionKey, sessionValid } from "./password.js";
import { featuresRoutes } from "./pages/features.js";
import { maintenanceRoutes, movedPage, movedRoutes } from "./pages/maintenance.js";
import { booksRoutes } from "./pages/books.js";
import { notebookRoutes } from "./pages/notebook.js";
import { settingsRoutes } from "./pages/settings.js";
import { needsSetup, SETUP_PATH, setupRoutes } from "./pages/setup.js";
import { statusRoutes } from "./pages/status.js";
import { sendAsVinhRoutes } from "./pages/send-as-vinh.js";
import { zaloRoutes } from "./pages/zalo.js";
import { handleRelay, RELAY_PATH } from "./relay.js";
import { MAX_UPLOAD_BYTES, receiveMoveUpload } from "./upload.js";
import { resetOverride, storeOverride } from "./settings-audit.js";

export type StartAdminOptions = {
  /** 0 picks a free port (tests). */
  port: number;
  /**
   * The address to listen on: 127.0.0.1 by default. Any other address (a server, a container) needs a dashboard
   * password first: without one `startAdmin` throws `AdminBindRefusedError` and listens nowhere.
   */
  host?: string;
  /** Proxy addresses whose `X-Forwarded-For` is believed (a reverse proxy in front of a server); none by default. */
  trustedProxies?: readonly string[];
  /** On a non-loopback address: the host names the page answers to (`bot.example.org`); empty answers to any name. */
  publicHosts?: readonly string[];
  tokenFile: string;
  deps: AdminDeps;
  clock: Clock;
  log: AdminLog;
  /** Largest machine-move file the page accepts (default 2 GB; tests set less). */
  maxUploadBytes?: number;
  /** Free bytes on the data disk (default: statfs; tests inject). */
  freeBytes?: (dir: string) => Promise<number>;
};

/** Thrown when the page would listen beyond this machine without a password. */
export class AdminBindRefusedError extends Error {
  constructor(readonly host: string) {
    super(`The admin page does not listen on ${host} without a dashboard password (run "bot admin set-password" or set LINGLOT_ADMIN_PASSWORD)`);
    this.name = "AdminBindRefusedError";
  }
}

export const isLoopbackHost = (h: string): boolean => h === "127.0.0.1" || h === "localhost" || h === "::1";
const isLoopbackAddress = (a: string | undefined): boolean => a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1";

/** Where the page may listen: loopback always, anything else only once a password is stored. */
export function adminBindAllowed(host: string, hasPassword: boolean): boolean {
  return isLoopbackHost(host) || hasPassword;
}

/** A host name the page answers to on a server (the port, if any, is ignored; no list answers to any name). */
export function publicHostAllowed(host: string | undefined, allowed: readonly string[]): boolean {
  if (host === undefined || host === "") return false;
  if (allowed.length === 0) return true;
  const name = host.replace(/:\d+$/, "").toLowerCase();
  return allowed.some((a) => a.toLowerCase() === name);
}

export type AdminServer = {
  /** Includes `?t=<token>`: the first load signs the browser in and strips it. */
  url: string;
  port: number;
  close(): Promise<void>;
};

const ROUTES: Record<string, Page> = { ...statusRoutes, ...zaloRoutes, ...sendAsVinhRoutes, ...featuresRoutes, ...booksRoutes, ...notebookRoutes, ...settingsRoutes, ...maintenanceRoutes, ...setupRoutes };
const MAX_BODY = 64 * 1024;
/** The machine-move file upload: the raw file as the body, the CSRF value in a header (admin.js sends it). */
const UPLOAD_PATH = "/bao-tri/tai-len";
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
  const bindHost = o.host ?? "127.0.0.1";
  const passwords = new PasswordStore(dirname(o.tokenFile));
  if (!adminBindAllowed(bindHost, passwords.isSet())) throw new AdminBindRefusedError(bindHost);
  const loopbackOnly = isLoopbackHost(bindHost);
  // Password attempts and one-time codes are limited separately (see LoginLimit for the chosen trade-off).
  const limit = new LoginLimit({ perMinute: 30, burst: 10 });
  const codeLimit = new LoginLimit();
  let floodAlertAt = 0;
  /** The shared bucket ran dry: one alert an hour says a flood of sign-in attempts is on. */
  const onFlood = (): void => {
    const now = clock.now().getTime();
    if (now - floodAlertAt < 3600_000) return;
    floodAlertAt = now;
    log.warn({}, "dashboard sign-in attempts are being throttled");
    try {
      deps.bot.services.alerts.raise({
        level: "warn", key: "admin.sign-in-flood",
        titleVi: "Rất nhiều lần thử đăng nhập Bảng điều khiển", detailVi: "Đang có rất nhiều lần thử đăng nhập nên bot tạm làm chậm việc đăng nhập bằng mật khẩu. Nếu cần vào ngay, dùng mã một lần (“Quên mật khẩu?”). Nếu không phải người của trung tâm, báo Tri.",
        titleEn: "Very many dashboard sign-in attempts", detailEn: "There are very many sign-in attempts, so the bot is slowing password sign-ins. To get in now, use a one-time code (“Forgot the password?”). If it was not someone from the centre, tell Tri.",
      });
    } catch {
      // the log line above still says it
    }
  };
  const token = ensureToken(o.tokenFile);
  /** The CSRF value of a browser signed in with the token (link or cookie, this machine only): bound to the token. */
  const tokenCsrf = csrfFor(token);
  /** The CSRF value of a browser signed in with the password: bound to its own session, so no other browser has it. */
  const sessionCsrf = (sessionValue: string): string => createHmac("sha256", token).update(`csrf|${sessionValue}`).digest("hex");
  /** The sign-in and reset forms' value: before any session, and refused by every signed-in route. */
  const preCsrf = createHmac("sha256", token).update("csrf|pre-session").digest("hex");
  const csrfCookieOf = (value: string): string => `${CSRF_COOKIE}=${value}; SameSite=Strict; Path=/`;
  const preCookie = `${PRE_CSRF_COOKIE}=${preCsrf}; SameSite=Strict; Path=/`;
  let port = o.port;
  const flashes: { text: T; error?: boolean }[] = [];
  const { deps, clock, log } = o;
  const signIn = new SignInLimit({ file: signInLimitFile(deps.dataDir), clock });

  /** The session cookie keyed to the password stored now (a changed password makes every older one invalid). */
  const currentKey = (): Buffer | undefined => {
    const fp = passwords.fingerprint();
    return fp === undefined ? undefined : sessionKey(token, fp);
  };
  /** A new session for this browser: its cookie and the CSRF cookie bound to it. */
  const newSessionCookies = (req: IncomingMessage): string[] => {
    const key = currentKey();
    if (key === undefined) return [`${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`];
    const value = makeSession(key, clock.now());
    return [`${SESSION_COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${secureOf(req)}`, csrfCookieOf(sessionCsrf(value))];
  };

  const sendPage = (res: ServerResponse, r: PageResult, path: string, fallbackTitle: T, csrf: string, reissueCsrf: boolean, lang: UiLang, logoutCsrf?: string): void => {
    const cookies = [...(r.cookies ?? []), ...(reissueCsrf && !r.redirect ? [csrfCookieOf(csrf)] : [])];
    if (r.redirect) {
      res.writeHead(303, { location: r.redirect, ...(cookies.length ? { "set-cookie": cookies } : {}) });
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
      ...(logoutCsrf ? { logoutCsrf } : {}),
    });
    text(res, r.status ?? 200, page, "text/html; charset=utf-8", cookies.length ? { "set-cookie": cookies } : {});
  };

  /** A sign-in page (no menu): the login form or the reset form, with the CSRF cookie it needs. */
  const sendBare = (res: ServerResponse, status: number, title: T, body: ReturnType<typeof loginBody>, lang: UiLang): void => {
    text(res, status, renderPage({ title, lang, path: LOGIN_PATH, body, bare: true }), "text/html; charset=utf-8", { "set-cookie": preCookie });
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

    const loopbackHost = hostAllowed(req.headers.host, port);
    if (!loopbackHost && (loopbackOnly || !publicHostAllowed(req.headers.host, o.publicHosts ?? []))) return text(res, 403, say1(SERVER.badHost));
    // The token (link, cookie or Bearer) works only from this machine itself; anyone else signs in with the password.
    const local = loopbackHost && isLoopbackAddress(req.socket.remoteAddress);

    // For a container's health check: no sign-in, says only whether the bot runs.
    if (url.pathname === "/healthz" && method === "GET") {
      const phase = deps.bot.status().phase;
      return text(res, phase === "running" ? 200 : 503, `${phase}\n`);
    }
    if (method === "GET" && url.pathname === "/static/admin.css") return text(res, 200, CSS, "text/css; charset=utf-8");
    if (method === "GET" && url.pathname === "/static/admin.js") return text(res, 200, APP_JS, "text/javascript; charset=utf-8");

    if (url.pathname === RELAY_PATH) return handleRelay(req, res, { deps, clock, log, moved: isMoved(deps.dataDir), readText });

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
    // A Bearer token is for the API (command line); pages need the browser cookie.
    const viaBearer = local && isApi && bearer !== undefined && safeEqual(bearer, token);
    const viaCookie = local && !isApi && safeEqual(cookies[COOKIE_NAME], token);
    const sessionKeyNow = currentKey();
    const viaSession = !isApi && sessionKeyNow !== undefined && sessionValid(sessionKeyNow, cookies[SESSION_COOKIE], clock.now());
    const queryToken = url.searchParams.get("t");
    const address = clientAddress(req, o.trustedProxies ?? []);

    // Signing in with the password, and the one-time code printed on the machine.
    if (!isApi && (url.pathname === LOGIN_PATH || url.pathname === FORGOT_PATH)) {
      const forgot = url.pathname === FORGOT_PATH;
      const title = forgot ? LOGIN.forgotTitle : LOGIN.title;
      // The reset page answers only a browser on this machine itself, judged by the socket, never by a header (a request
      // that a proxy forwarded is refused even when the proxy sits on this machine). The code is printed here too.
      const onThisMachine = isLoopbackAddress(req.socket.remoteAddress) && req.headers["x-forwarded-for"] === undefined && req.headers.forwarded === undefined;
      if (forgot && !onThisMachine) return sendBare(res, 404, title, onlyHereBody({ lang }), lang);
      const show = (status: number, error?: T, next = "/"): void =>
        sendBare(res, status, title, forgot ? forgotBody({ lang, csrf: preCsrf, ...(error ? { error } : {}) }) : loginBody({ lang, csrf: preCsrf, next, hasPassword: passwords.isSet(), ...(error ? { error } : {}) }), lang);
      if (method === "GET") return show(200, undefined, safeNext(url.searchParams.get("next")));
      if (method !== "POST") return text(res, 405, say1(SERVER.notSupported), "text/plain; charset=utf-8", { allow: "GET, POST" });
      const form = await readForm(req);
      if (!form) return text(res, 413, say1(SERVER.tooLarge));
      if (!safeEqual(form.get("_csrf") ?? undefined, preCsrf) || !safeEqual(cookies[PRE_CSRF_COOKIE], preCsrf)) return text(res, 403, say1(SERVER.noCsrf));
      const next = safeNext(form.get("next"));
      const waitText = (d: Date): T => LOGIN.wait(formatVn(d, "vi").slice(0, 5));
      if (forgot) {
        const pw = form.get("password") ?? "";
        const problem = passwordProblem(pw, form.get("again") ?? "");
        if (problem) return show(400, PASSWORD_PROBLEM[problem]);
        // Only this machine reaches this page (checked above), so no one far away can guess; wrong codes still back off.
        const blocked = codeLimit.blockedUntil(address, clock.now());
        if (blocked) return show(429, waitText(blocked));
        if (passwords.useResetCode(form.get("code") ?? "", clock.now()) !== "ok") {
          codeLimit.failed(address, clock.now());
          log.warn({ address }, "dashboard reset code refused");
          return show(401, LOGIN.badCode);
        }
        passwords.set(pw, clock.now());
        codeLimit.succeeded(address);
        log.info({ address }, "dashboard password set with a one-time code");
        flashes.push({ text: LOGIN.saved });
        return void (res.writeHead(303, { location: "/", "set-cookie": newSessionCookies(req) }), res.end());
      }
      const blocked = limit.blockedUntil(address, clock.now());
      if (blocked) return show(429, waitText(blocked), next);
      if (!limit.take(clock.now())) {
        onFlood();
        return show(429, LOGIN.busy, next);
      }
      if (!passwords.isSet() || !passwords.verify(form.get("password") ?? "")) {
        limit.failed(address, clock.now());
        log.warn({ address }, "dashboard sign-in refused");
        return show(401, passwords.isSet() ? LOGIN.wrong : undefined, next);
      }
      limit.succeeded(address);
      log.info({ address }, "dashboard sign-in");
      return void (res.writeHead(303, { location: next, "set-cookie": newSessionCookies(req) }), res.end());
    }

    // First load: ?t=<token> on a GET signs the browser in, then the token is stripped from the address.
    if (local && !isApi && method === "GET" && queryToken !== null && safeEqual(queryToken, token)) {
      url.searchParams.delete("t");
      const cleaned = `/${url.pathname.replace(/^\/+/, "")}${url.search}`;
      return void (res.writeHead(303, {
        location: cleaned,
        "set-cookie": [`${COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=/`, csrfCookieOf(tokenCsrf)],
      }), res.end());
    }
    if (!viaBearer && !viaCookie && !viaSession) {
      // A person opening a page gets the sign-in form; anything else (API, a form post) the plain refusal.
      if (!isApi && method === "GET") return sendBare(res, 401, LOGIN.title, loginBody({ lang, csrf: preCsrf, next: safeNext(url.pathname), hasPassword: passwords.isSet() }), lang);
      return text(res, 401, say1(SERVER.needToken));
    }
    // This browser's CSRF value: bound to its session when it signed in with the password, else to the token.
    const csrf = viaSession ? sessionCsrf(cookies[SESSION_COOKIE] ?? "") : tokenCsrf;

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

    if (method === "POST" && url.pathname === LOGOUT_PATH) {
      const body = await readForm(req);
      if (!body || !safeEqual(body.get("_csrf") ?? undefined, csrf) || !safeEqual(cookies[CSRF_COOKIE], csrf)) return text(res, 403, say1(SERVER.noCsrf));
      flashes.push({ text: LOGIN.loggedOut });
      return void (res.writeHead(303, {
        location: LOGIN_PATH,
        "set-cookie": [`${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`, `${COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`],
      }), res.end());
    }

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

    // A fresh install (no control group yet) opens on the setup page instead of the status page.
    if (!moved && method === "GET" && url.pathname === "/" && needsSetup({ deps })) return void (res.writeHead(303, { location: SETUP_PATH }), res.end());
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
      auth: { passwords, limit, address, sessionCookies: () => newSessionCookies(req) },
    };
    sendPage(res, await handler(ctx), url.pathname, page.title, csrf, method === "GET", lang, viaSession ? csrf : undefined);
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
    server.listen(o.port, bindHost, () => {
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

/**
 * Who is asking: the socket's address, or, when that is a trusted proxy, the last address in `X-Forwarded-For` that is
 * not itself a trusted proxy. With no trusted proxy the header is ignored (anyone can write it).
 */
export function clientAddress(req: Pick<IncomingMessage, "socket" | "headers">, trusted: readonly string[]): string {
  const strip = (a: string): string => a.trim().replace(/^::ffff:(?=\d)/, "");
  const peer = strip(req.socket.remoteAddress ?? "?");
  if (!trusted.includes(peer)) return peer;
  const chain = (firstHeader(req.headers["x-forwarded-for"]) ?? "").split(",").map(strip).filter((x) => x !== "");
  for (let i = chain.length - 1; i >= 0; i--) if (!trusted.includes(chain[i] ?? "")) return chain[i] ?? peer;
  return peer;
}

/** `; Secure` when the browser reached the page over https (directly, or through a proxy that says so). */
function secureOf(req: IncomingMessage): string {
  const tls = (req.socket as { encrypted?: boolean }).encrypted === true;
  return tls || firstHeader(req.headers["x-forwarded-proto"])?.split(",")[0]?.trim() === "https" ? "; Secure" : "";
}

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
  // Tri's command line. `bot settings set`, `bot settings reset`: any setting, whatever its edit class on the page; `bot notes …`: an entry of the notebook page.
  if ((path === "/api/settings/reset" || path === "/api/settings/set" || path === "/api/notes") && method === "POST") {
    const body = await readText(req);
    if (body === undefined) return reply({ status: 413, body: { error: "too large" } });
    let o: { scope?: unknown; path?: unknown; classId?: unknown; text?: unknown; does?: unknown; id?: unknown; why?: unknown; kind?: unknown } = {};
    try {
      o = JSON.parse(body || "{}") as typeof o;
    } catch {
      return reply({ status: 400, body: { error: "bad json" } });
    }
    if (path === "/api/notes") {
      if (typeof o.id !== "number" || (o.does !== "done" && o.does !== "forget")) return reply({ status: 400, body: { error: "does and id required" } });
      const [action, args] = o.does === "done" ? ["notebook.decide", { status: "done", comment: typeof o.why === "string" ? o.why : "", tell: false }] as const : o.kind === "reminder" ? ["notebook.unremind", {}] as const : ["notebook.drop", { fact: o.kind === "fact" }] as const;
      const out = await deps.bot.services.commands.run({ action, args: { ...args, id: o.id, nonce: randomUUID() }, requester: { kind: "admin-page" }, reason: `bot notes ${o.does}` });
      const ok = out.status === "done" && (out.result?.data as { ok?: boolean } | undefined)?.ok !== false;
      return reply({ status: ok ? 200 : 404, body: { ok } });
    }
    if (typeof o.scope !== "string" || typeof o.path !== "string") return reply({ status: 400, body: { error: "scope and path required" } });
    const at = { scope: o.scope, path: o.path, classId: typeof o.classId === "string" ? o.classId : "", actor: "cli" };
    if (path === "/api/settings/set") {
      if (typeof o.text !== "string") return reply({ status: 400, body: { error: "text required" } });
      try {
        const r = storeOverride(deps.bot.services, clock, { ...at, text: o.text, reason: "bot settings set" });
        log.info({ scope: at.scope, path: at.path, classId: at.classId }, "setting changed from the command line");
        return reply({ status: 200, body: { ok: true, old: r.old ?? null, value: r.value } });
      } catch (err) {
        if (!(err instanceof SettingsError)) throw err;
        return reply({ status: 422, body: { ok: false, error: err.messageVi } });
      }
    }
    const r = resetOverride(deps.bot.services, clock, { ...at, reason: "bot settings reset" });
    if (r.ok) log.info({ scope: o.scope, path: o.path }, "setting reset from the command line");
    return reply(r.ok ? { status: 200, body: { ok: true, old: r.old } } : { status: 404, body: { ok: false, error: "no such override" } });
  }
  if (path === "/api/status" && method === "GET") return reply(apiStatus(deps));
  if (path === "/api/check" && method === "GET") return reply(await apiCheck(deps));
  return reply({ status: 404, body: { error: "not found" } });
}
