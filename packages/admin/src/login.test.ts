import { existsSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SecretMeta, SecretStore } from "@linglot/host";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { AdminBindRefusedError, clientAddress, createQrHolder, PasswordStore, startAdmin, type AdminDeps, type AdminServer } from "./index.js";
import { addressKey, LoginLimit, makeSession, sessionKey, sessionValid } from "./password.js";

class NoSecrets implements SecretStore {
  get(): Promise<string | undefined> {
    return Promise.resolve(undefined);
  }
  set(): Promise<void> {
    return Promise.resolve();
  }
  list(): Promise<string[]> {
    return Promise.resolve([]);
  }
  meta(): Promise<SecretMeta | undefined> {
    return Promise.resolve(undefined);
  }
}

type Res = { status: number; headers: Record<string, string | string[] | undefined>; body: string };

let tb: TestBot;
let srv: AdminServer;
let passwords: PasswordStore;
const quiet = { info() {}, warn() {}, error() {} };

function send(o: { method?: string; path: string; headers?: Record<string, string>; body?: string; host?: string }): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: srv.port, method: o.method ?? "GET", path: o.path, headers: { host: o.host ?? `127.0.0.1:${srv.port}`, ...o.headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end(o.body);
  });
}

const cookiesOf = (r: Res): string[] => (r.headers["set-cookie"] as string[] | undefined) ?? [];
const pair = (c: string): string => c.split(";")[0] ?? "";

/** The CSRF cookie the sign-in page hands out (the form must echo it). */
async function csrfFromLoginPage(host?: string): Promise<string> {
  const r = await send({ path: "/dang-nhap", ...(host ? { host } : {}) });
  return pair(cookiesOf(r).find((c) => c.startsWith("lgl_csrf_pre=")) ?? "").slice("lgl_csrf_pre=".length);
}

async function postForm(path: string, fields: Record<string, string>, o: { cookie?: string; headers?: Record<string, string>; host?: string } = {}): Promise<Res> {
  const csrf = await csrfFromLoginPage(o.host);
  const cookie = [`lgl_csrf_pre=${csrf}`, "lgl_lang=en", ...(o.cookie ? [o.cookie] : [])].join("; ");
  return send({
    method: "POST", path, body: new URLSearchParams({ _csrf: csrf, ...fields }).toString(), ...(o.host ? { host: o.host } : {}),
    headers: { cookie, "content-type": "application/x-www-form-urlencoded", ...o.headers },
  });
}

const login = (password: string, headers: Record<string, string> = {}): Promise<Res> => postForm("/dang-nhap", { password, next: "/cai-dat" }, { headers });

async function begin(o: { host?: string; publicHosts?: string[]; trustedProxies?: string[] } = {}): Promise<void> {
  const deps: AdminDeps = {
    bot: tb.bot, channel: tb.channel, secrets: new NoSecrets(), qr: createQrHolder(tb.clock), dataDir: tb.dir, version: "9.9.9-test",
    doctor: () => Promise.resolve([]),
    backupNow: () => Promise.resolve({ file: "x", bytes: 1 }),
  };
  srv = await startAdmin({ port: 0, ...(o.trustedProxies ? { trustedProxies: o.trustedProxies } : {}), host: o.host ?? "127.0.0.1", ...(o.publicHosts ? { publicHosts: o.publicHosts } : {}), tokenFile: join(tb.dir, "config", "admin-token"), deps, clock: tb.clock, log: quiet });
}

beforeEach(async () => {
  tb = await createTestBot();
  passwords = new PasswordStore(join(tb.dir, "config"));
});
afterEach(async () => {
  await (srv as AdminServer | undefined)?.close();
  srv = undefined as unknown as AdminServer;
  await tb.close();
});

describe("signing in with the dashboard password", () => {
  it("shows the sign-in page (401) to a browser that is not signed in, and says when no password is set", async () => {
    await begin();
    const r = await send({ path: "/cai-dat", headers: { cookie: "lgl_lang=en" } });
    expect(r.status).toBe(401);
    expect(r.body).toContain("The dashboard has no password yet");
    expect(r.body).not.toContain('<nav aria-label="Main menu">');
    expect(cookiesOf(r).some((c) => c.startsWith("lgl_csrf_pre="))).toBe(true);
    expect((await login("whatever-password")).status).toBe(401);
  });

  it("refuses a wrong password and signs in with the right one: HttpOnly, SameSite=Strict, Secure only over https", async () => {
    passwords.set("correct horse", tb.clock.now());
    await begin();
    const bad = await login("wrong horse");
    expect(bad.status).toBe(401);
    expect(bad.body).toContain("The password is not right");
    expect(cookiesOf(bad).some((c) => c.startsWith("lgl_session="))).toBe(false);

    const good = await login("correct horse");
    expect(good.status).toBe(303);
    expect(good.headers.location).toBe("/cai-dat");
    const session = cookiesOf(good).find((c) => c.startsWith("lgl_session=")) ?? "";
    expect(session).toContain("HttpOnly");
    expect(session).toContain("SameSite=Strict");
    expect(session).not.toContain("Secure");
    const page = await send({ path: "/cai-dat", headers: { cookie: `${pair(session)}; lgl_lang=en` } });
    expect(page.status).toBe(200);
    expect(page.body).toContain("Sign out");

    const viaProxy = await login("correct horse", { "x-forwarded-proto": "https" });
    expect(cookiesOf(viaProxy).find((c) => c.startsWith("lgl_session="))).toContain("; Secure");
  });

  it("never sends the browser to another site after signing in", async () => {
    passwords.set("correct horse", tb.clock.now());
    await begin();
    for (const next of ["//evil.example/x", "/\\evil.example", "https://evil.example/"]) {
      const r = await postForm("/dang-nhap", { password: "correct horse", next });
      expect(r.headers.location).toBe("/");
    }
  });

  it("pauses signing in after 5 wrong passwords from one address, for 15 minutes", async () => {
    passwords.set("correct horse", tb.clock.now());
    await begin();
    for (let i = 0; i < 5; i++) expect((await login(`wrong ${i}`)).status).toBe(401);
    const paused = await login("correct horse");
    expect(paused.status).toBe(429);
    expect(paused.body).toContain("signing in is paused until");
    await tb.clock.advance(15 * 60_000 + 1000);
    expect((await login("correct horse")).status).toBe(303);
  });

  it("a reset code still works while password sign-in is paused, and wrong codes never pause password sign-in", async () => {
    passwords.set("correct horse", tb.clock.now());
    await begin({ trustedProxies: ["127.0.0.1"] });
    const a = { headers: { "x-forwarded-for": "198.51.100.1" } };
    const b = { headers: { "x-forwarded-for": "198.51.100.2" } };
    for (let i = 0; i < 5; i++) await postForm("/dang-nhap", { password: `wrong ${i}`, next: "/" }, a);
    expect((await postForm("/dang-nhap", { password: "correct horse" }, a)).status).toBe(429);
    const code = passwords.createResetCode(tb.clock.now());
    expect((await postForm("/quen-mat-khau", { code, password: "new password 1", again: "new password 1" }, a)).status).toBe(303);
    for (let i = 0; i < 6; i++) await postForm("/quen-mat-khau", { code: "AAAA-AAAA", password: "new password 2", again: "new password 2" }, b);
    expect((await postForm("/dang-nhap", { password: "new password 1" }, b)).status).toBe(303);
  });

  it("each failure past five doubles the wait for that address only; a success forgets it", () => {
    const limit = new LoginLimit();
    const t0 = new Date("2026-12-21T00:00:00Z");
    for (let i = 0; i < 6; i++) limit.failed("1.2.3.4", t0);
    expect(limit.blockedUntil("1.2.3.4", t0)?.getTime()).toBe(t0.getTime() + 30 * 60_000);
    expect(limit.blockedUntil("5.6.7.8", t0)).toBeUndefined();
    for (let i = 0; i < 20; i++) limit.failed("1.2.3.4", t0);
    expect(limit.blockedUntil("1.2.3.4", t0)?.getTime()).toBe(t0.getTime() + 24 * 3600_000);
    limit.succeeded("1.2.3.4");
    expect(limit.blockedUntil("1.2.3.4", t0)).toBeUndefined();
    expect(addressKey("2001:db8:1:2:aaaa::1")).toBe(addressKey("2001:db8:1:2:bbbb:cccc:dddd:eeee"));
    expect(addressKey("::ffff:10.0.0.7")).toBe("10.0.0.7");
    for (let i = 0; i < 5; i++) limit.failed(`2001:db8:1:2::${i + 1}`, t0);
    expect(limit.blockedUntil("2001:db8:1:2::99", t0)).toBeDefined();
  });

  it("shares one bucket across addresses: a burst of 10, then 30 a minute", () => {
    const limit = new LoginLimit({ perMinute: 30, burst: 10 });
    const t0 = new Date("2026-12-21T00:00:00Z");
    for (let i = 0; i < 10; i++) expect(limit.take(t0)).toBe(true);
    expect(limit.take(t0)).toBe(false);
    expect(limit.take(new Date(t0.getTime() + 1000))).toBe(false);
    expect(limit.take(new Date(t0.getTime() + 2000))).toBe(true);
  });

  it("a full table never drops a blocked entry: new addresses share one overflow entry with its own backoff", () => {
    const t0 = new Date("2026-12-21T00:00:00Z");
    const small = new LoginLimit({ maxEntries: 2 });
    for (let i = 0; i < 5; i++) small.failed("10.0.0.1", t0);
    small.failed("10.0.0.2", t0);
    for (let i = 0; i < 5; i++) small.failed(`10.0.1.${i}`, t0); // five newcomers, one shared entry
    expect(small.blockedUntil("10.0.0.1", t0)).toBeDefined();
    expect(small.blockedUntil("10.0.0.2", t0)).toBeUndefined();
    expect(small.blockedUntil("10.0.9.9", t0)).toBeDefined(); // the overflow group is throttled together
    expect(small.blockedUntil("10.0.9.9", new Date(t0.getTime() + 16 * 60_000))).toBeUndefined(); // never refused outright
  });

  it("an empty password bucket says 'try again shortly', raises one alert, and leaves the one-time code working", async () => {
    passwords.set("correct horse", tb.clock.now());
    await begin({ trustedProxies: ["127.0.0.1"] });
    const raised: string[] = [];
    const alerts = tb.bot.services.alerts;
    const real = alerts.raise.bind(alerts);
    alerts.raise = (a) => {
      raised.push(a.key);
      return real(a);
    };
    // Twelve addresses (named by a trusted proxy): none is blocked on its own, the shared bucket runs dry.
    const statuses: number[] = [];
    let last = "";
    for (let i = 0; i < 13; i++) {
      const r = await postForm("/dang-nhap", { password: "wrong" }, { headers: { "x-forwarded-for": `198.51.100.${i}` } });
      statuses.push(r.status);
      last = r.body;
    }
    expect(statuses.slice(0, 10).every((x) => x === 401)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429, 429]);
    expect(last).toContain("too many sign-in attempts");
    expect(raised.filter((k) => k === "admin.sign-in-flood")).toHaveLength(1);
    // The one-time code has its own limit: it still works.
    const code = passwords.createResetCode(tb.clock.now());
    expect((await postForm("/quen-mat-khau", { code, password: "new password 1", again: "new password 1" }, { headers: { "x-forwarded-for": "198.51.100.200" } })).status).toBe(303);
  });

  it("a valid code signs in during a full password flood, even while its address's code backoff runs", async () => {
    passwords.set("correct horse", tb.clock.now());
    await begin({ trustedProxies: ["127.0.0.1"] });
    const from = (n: number): { headers: Record<string, string> } => ({ headers: { "x-forwarded-for": `198.51.100.${n}` } });
    for (let i = 0; i < 15; i++) await postForm("/dang-nhap", { password: "wrong" }, from(i));
    expect((await postForm("/dang-nhap", { password: "correct horse" }, from(99))).status).toBe(429);
    let bad: Res | undefined;
    for (let i = 0; i < 5; i++) bad = await postForm("/quen-mat-khau", { code: "AAAAA-AAAAA", password: "new password 2", again: "new password 2" }, from(50));
    expect(bad?.status).toBe(429); // this address is now in its code backoff
    const code = passwords.createResetCode(tb.clock.now());
    const ok = await postForm("/quen-mat-khau", { code, password: "new password 1", again: "new password 1" }, from(50));
    expect(ok.status).toBe(303);
    expect(cookiesOf(ok).some((c) => c.startsWith("lgl_session="))).toBe(true);
  });

  it("believes X-Forwarded-For only from a trusted proxy", () => {
    const req = (peer: string, xff?: string): Parameters<typeof clientAddress>[0] => ({ socket: { remoteAddress: peer }, headers: xff ? { "x-forwarded-for": xff } : {} }) as Parameters<typeof clientAddress>[0];
    expect(clientAddress(req("203.0.113.9", "1.1.1.1"), [])).toBe("203.0.113.9");
    expect(clientAddress(req("10.0.0.2", "6.6.6.6, 198.51.100.7"), ["10.0.0.2"])).toBe("198.51.100.7");
    expect(clientAddress(req("::ffff:10.0.0.2", "198.51.100.7, 10.0.0.3"), ["10.0.0.2", "10.0.0.3"])).toBe("198.51.100.7");
  });

  it("binds the CSRF value to the session: the sign-in page's value and another browser's are refused", async () => {
    passwords.set("correct horse", tb.clock.now());
    await begin();
    const signIn = async (): Promise<{ cookie: string; csrf: string }> => {
      const set = cookiesOf(await login("correct horse")).map(pair);
      return { cookie: set.join("; "), csrf: (set.find((c) => c.startsWith("lgl_csrf=")) ?? "").slice("lgl_csrf=".length) };
    };
    const a = await signIn();
    const b = await signIn();
    expect(a.csrf).not.toBe(b.csrf);
    const pre = await csrfFromLoginPage();
    const change = (cookie: string, csrf: string): Promise<Res> =>
      send({ method: "POST", path: "/cai-dat/sua", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: csrf, scope: "outbox", path: "globalPerMinute", value: "7", typed: "THAY DOI" }).toString() });
    expect((await change(`${a.cookie}; lgl_csrf=${pre}`, pre)).status).toBe(403);
    expect((await change(`${a.cookie.replace(a.csrf, b.csrf)}`, b.csrf)).status).toBe(403);
    expect((await change(a.cookie, a.csrf)).status).toBe(303);
    // The sign-in form refuses a signed-in page's value too.
    const r = await send({ method: "POST", path: "/dang-nhap", headers: { cookie: `lgl_csrf_pre=${a.csrf}`, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: a.csrf, password: "correct horse" }).toString() });
    expect(r.status).toBe(403);
  });

  it("a new password signs every other browser out", async () => {
    passwords.set("correct horse", tb.clock.now());
    await begin();
    const old = pair(cookiesOf(await login("correct horse")).find((c) => c.startsWith("lgl_session=")) ?? "");
    passwords.set("battery staple", tb.clock.now());
    expect((await send({ path: "/", headers: { cookie: old } })).status).toBe(401);
  });

  it("a session ends after 30 days", () => {
    const key = sessionKey("a".repeat(64), "fingerprint");
    const now = new Date("2026-12-21T00:00:00Z");
    const value = makeSession(key, now);
    expect(sessionValid(key, value, new Date(now.getTime() + 29 * 24 * 3600_000))).toBe(true);
    expect(sessionValid(key, value, new Date(now.getTime() + 31 * 24 * 3600_000))).toBe(false);
    expect(sessionValid(sessionKey("a".repeat(64), "other"), value, now)).toBe(false);
    expect(sessionValid(key, `${value.slice(0, -1)}0`, now)).toBe(value.endsWith("0"));
  });

  it("the one-time code printed on the machine sets a new password, once", async () => {
    passwords.set("correct horse", tb.clock.now());
    await begin();
    const code = passwords.createResetCode(tb.clock.now());
    expect(code).toMatch(/^[A-Z2-7]{5}-[A-Z2-7]{5}$/);
    expect(readFileSync(join(tb.dir, "config", "admin-reset-code"), "utf8")).not.toContain(code.replace("-", ""));
    expect((await postForm("/quen-mat-khau", { code, password: "short", again: "short" })).status).toBe(400);
    const ok = await postForm("/quen-mat-khau", { code: code.toLowerCase(), password: "new password 1", again: "new password 1" });
    expect(ok.status).toBe(303);
    expect(cookiesOf(ok).some((c) => c.startsWith("lgl_session="))).toBe(true);
    expect(passwords.verify("new password 1")).toBe(true);
    const again = await postForm("/quen-mat-khau", { code, password: "other password", again: "other password" });
    expect(again.status).toBe(401);
    expect(again.body).toContain("The code is wrong, has expired, or was destroyed");
  });

  it("a code dies after 5 wrong attempts in total, from any address", async () => {
    passwords.set("correct horse", tb.clock.now());
    await begin({ trustedProxies: ["127.0.0.1"] });
    const code = passwords.createResetCode(tb.clock.now());
    for (let i = 0; i < 5; i++) {
      const r = await postForm("/quen-mat-khau", { code: "BBBBB-BBBBB", password: "new password 2", again: "new password 2" }, { headers: { "x-forwarded-for": `203.0.113.${i}` } });
      expect(r.status).toBe(401);
    }
    expect(existsSync(join(tb.dir, "config", "admin-reset-code"))).toBe(false);
    expect((await postForm("/quen-mat-khau", { code, password: "new password 1", again: "new password 1" }, { headers: { "x-forwarded-for": "203.0.113.99" } })).status).toBe(401);
    expect(passwords.verify("correct horse")).toBe(true);
  });

  it("an expired code is refused", async () => {
    await begin();
    const code = passwords.createResetCode(tb.clock.now());
    await tb.clock.advance(16 * 60_000);
    expect((await postForm("/quen-mat-khau", { code, password: "new password 1", again: "new password 1" })).status).toBe(401);
    expect(passwords.isSet()).toBe(false);
  });

  it("stores only a scrypt hash, in a file only its owner may read", async () => {
    passwords.set("correct horse", tb.clock.now());
    const text = readFileSync(join(tb.dir, "config", "admin-password"), "utf8");
    expect(text).not.toContain("correct horse");
    expect(JSON.parse(text)).toMatchObject({ v: 1, N: 32768, r: 8, p: 1 });
    if (process.platform !== "win32") {
      const { statSync } = await import("node:fs");
      expect(statSync(join(tb.dir, "config", "admin-password")).mode & 0o777).toBe(0o600);
    }
    await begin();
  });
});

describe("beyond this machine", () => {
  it("does not listen on another address without a password", async () => {
    await expect(begin({ host: "0.0.0.0" })).rejects.toBeInstanceOf(AdminBindRefusedError);
    passwords.set("correct horse", tb.clock.now());
    await begin({ host: "0.0.0.0", publicHosts: ["bot.example.org"] });
    expect((await send({ path: "/healthz" })).body).toBe("running\n");
  });

  it("answers only the named host, and the token link works only with this machine's own address", async () => {
    passwords.set("correct horse", tb.clock.now());
    await begin({ host: "0.0.0.0", publicHosts: ["bot.example.org"] });
    const token = readFileSync(join(tb.dir, "config", "admin-token"), "utf8").trim();
    expect((await send({ path: "/", host: "other.example" })).status).toBe(403);
    const viaName = await send({ path: `/?t=${token}`, host: "bot.example.org" });
    expect(viaName.status).toBe(401);
    expect(cookiesOf(viaName).some((c) => c.startsWith("lgl_admin="))).toBe(false);
    expect((await send({ path: "/api/status", host: "bot.example.org", headers: { authorization: `Bearer ${token}` } })).status).toBe(401);
    expect((await send({ path: `/?t=${token}` })).status).toBe(303);
    const r = await postForm("/dang-nhap", { password: "correct horse" }, { host: "bot.example.org" });
    expect(r.status).toBe(303);
  });
});
