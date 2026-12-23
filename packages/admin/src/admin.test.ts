import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Alerts, AuditLog, CHANNEL_REASONS, SignInLimit, signInLimitFile, type AlertSink, type ChannelStatus } from "@linglot/core";
import type { SecretMeta, SecretStore } from "@linglot/host";
import { FakeLauncherLink } from "@linglot/runtime";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { createQrHolder, startAdmin, type AdminDeps, type AdminServer } from "./index.js";
import { buildSupportZip } from "./support.js";

class MemorySecrets implements SecretStore {
  values = new Map<string, string>();
  metas = new Map<string, SecretMeta>();
  get(name: string): Promise<string | undefined> {
    return Promise.resolve(this.values.get(name));
  }
  set(name: string, value: string, opts?: { expiresAt?: string }): Promise<void> {
    this.values.set(name, value);
    this.metas.set(name, { setAt: "2026-12-18T03:00:00.000Z", ...(opts?.expiresAt ? { expiresAt: opts.expiresAt } : {}) });
    return Promise.resolve();
  }
  list(): Promise<string[]> {
    return Promise.resolve([...this.values.keys()]);
  }
  meta(name: string): Promise<SecretMeta | undefined> {
    return Promise.resolve(this.metas.get(name));
  }
}

type Res = { status: number; headers: Record<string, string | string[] | undefined>; body: string };

function send(srv: AdminServer, o: { method?: string; path: string; headers?: Record<string, string>; body?: string; host?: string }): Promise<Res> {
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

const SECRET_VALUE = "sk-test-DO-NOT-SHOW-123456";
let tb: TestBot;
let srv: AdminServer;
let secrets: MemorySecrets;
let qr: ReturnType<typeof createQrHolder>;
let token: string;
let cookie: string;
let csrf: string;
let deps: AdminDeps;
const backups: string[] = [];

/** Signs in as a browser would: ?t= then the cookies. */
async function login(): Promise<void> {
  const r = await send(srv, { path: `/?t=${token}` });
  const set = (r.headers["set-cookie"] as string[]).map((c) => c.split(";")[0] ?? "");
  // These tests read the Vietnamese page; admin-lang.test.ts covers English and Song ngữ.
  cookie = `${set.join("; ")}; lgl_lang=vi`;
  csrf = (set.find((c) => c.startsWith("lgl_csrf=")) ?? "").slice("lgl_csrf=".length);
}

const get = (path: string): Promise<Res> => send(srv, { path, headers: { cookie } });
const post = (path: string, fields: Record<string, string | string[]>, withCsrf = true): Promise<Res> => {
  const p = new URLSearchParams();
  if (withCsrf) p.set("_csrf", csrf);
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) p.append(k, x);
  return send(srv, { method: "POST", path, headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: p.toString() });
};

async function start(statusOverride?: Partial<ChannelStatus>): Promise<void> {
  const bot = statusOverride
    ? { status: () => ({ ...tb.bot.status(), channel: { ...tb.bot.status().channel, ...statusOverride } }), services: tb.bot.services }
    : tb.bot;
  deps = {
    bot, channel: tb.channel, secrets, qr, dataDir: tb.dir, version: "9.9.9-test",
    doctor: () => Promise.resolve([{ status: "ok" as const, textVi: "Mọi thứ ổn." }]),
    featureInfo: (id) => (id === "echo" ? { title: { vi: "Phản hồi thử", en: "Echo test" }, description: { vi: "Trả lời lại để thử.", en: "Answers back, for testing." } } : undefined),
    backupNow: () => {
      backups.push("x");
      return Promise.resolve({ file: join(tb.dir, "backups", "x.tar.gz"), bytes: 2048 });
    },
  };
  srv = await startAdmin({ port: 0, host: "127.0.0.1", tokenFile: join(tb.dir, "config", "admin-token"), deps, clock: tb.clock, log: { info() {}, warn() {}, error() {} } });
  token = readFileSync(join(tb.dir, "config", "admin-token"), "utf8").trim();
}

beforeEach(async () => {
  tb = await createTestBot();
  secrets = new MemorySecrets();
  qr = createQrHolder(tb.clock);
  backups.length = 0;
  await start();
});
afterEach(async () => {
  await srv.close();
  await tb.close();
});

describe("access control", () => {
  it("creates a 64-hex token file and puts the token in the returned url", () => {
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(srv.url).toBe(`http://127.0.0.1:${srv.port}/?t=${token}`);
  });

  it("answers 401 without a token and with a wrong one", async () => {
    expect((await send(srv, { path: "/" })).status).toBe(401);
    expect((await send(srv, { path: "/?t=" + "0".repeat(64) })).status).toBe(401);
    expect((await send(srv, { path: "/api/status", headers: { authorization: "Bearer nope" } })).status).toBe(401);
    expect((await send(srv, { path: "/", headers: { cookie: "lgl_admin=nope" } })).status).toBe(401);
  });

  it("proves it holds the token without needing it: /api/whoami answers HMAC-SHA256(token, nonce)", async () => {
    const nonce = "ab".repeat(16);
    const r = await send(srv, { path: `/api/whoami?nonce=${nonce}` });
    expect(r.status).toBe(200);
    expect(r.body.trim()).toBe(createHmac("sha256", token).update(nonce).digest("hex"));
    expect(r.body).not.toContain(token);
    expect((await send(srv, { path: "/api/whoami?nonce=xyz" })).status).toBe(400);
    expect((await send(srv, { path: "/api/whoami" })).status).toBe(400);
  });

  it("answers 403 for a Host header that is not this machine's loopback address, even with a good token", async () => {
    expect((await send(srv, { path: `/?t=${token}`, host: `evil.example:${srv.port}` })).status).toBe(403);
    expect((await send(srv, { path: "/api/status", host: "127.0.0.1", headers: { authorization: `Bearer ${token}` } })).status).toBe(403);
    expect((await send(srv, { path: "/api/status", host: `localhost:${srv.port}`, headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
  });

  it("?t= signs in with an HttpOnly SameSite=Strict cookie and redirects to the address without the token", async () => {
    const r = await send(srv, { path: `/zalo?t=${token}` });
    expect(r.status).toBe(303);
    expect(r.headers.location).toBe("/zalo");
    const cookies = r.headers["set-cookie"] as string[];
    const admin = cookies.find((c) => c.startsWith("lgl_admin="));
    expect(admin).toContain("HttpOnly");
    expect(admin).toContain("SameSite=Strict");
    expect(admin).toContain("Path=/");
    await login();
    const page = await get("/");
    expect(page.status).toBe(200);
    expect(page.body).toContain("Bảng điều khiển Linglot");
    expect(page.headers["content-security-policy"]).toBe("default-src 'self'; img-src 'self' data:; script-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    expect(page.headers["x-frame-options"]).toBe("DENY");
    expect(page.headers["referrer-policy"]).toBe("no-referrer");
  });

  it("a Bearer token works on the API only; pages need the browser cookie", async () => {
    const r = await send(srv, { path: "/api/status", headers: { authorization: `Bearer ${token}` } });
    expect(r.status).toBe(200);
    const body = JSON.parse(r.body) as { phase: string; version: string; queue: unknown; launcher: { connected: boolean } };
    expect(body.phase).toBe("running");
    expect(body.launcher.connected).toBe(false);
    // The cookie is not an API credential: the API is for the command line and the launcher.
    expect((await send(srv, { path: "/", headers: { authorization: `Bearer ${token}` } })).status).toBe(401);
    await login();
    expect((await send(srv, { path: "/api/status", headers: { cookie } })).status).toBe(401);
  });

  it("refuses a POST without the CSRF field, with a wrong one, or without the CSRF cookie", async () => {
    await login();
    expect((await post("/bao-tri/sao-luu", {}, false)).status).toBe(403);
    expect((await send(srv, { method: "POST", path: "/bao-tri/sao-luu", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: "_csrf=wrong" })).status).toBe(403);
    expect((await send(srv, { method: "POST", path: "/bao-tri/sao-luu", headers: { cookie: cookie.split("; ")[0] ?? "", "content-type": "application/x-www-form-urlencoded" }, body: `_csrf=${csrf}` })).status).toBe(403);
    expect(backups).toHaveLength(0);
    expect((await post("/bao-tri/sao-luu", {})).status).toBe(303);
    expect(backups).toHaveLength(1);
  });

  it("does not change state on GET and refuses other methods", async () => {
    await login();
    expect((await get("/bao-tri/sao-luu")).status).toBe(405);
    expect((await send(srv, { method: "DELETE", path: "/", headers: { cookie } })).status).toBe(405);
    expect(backups).toHaveLength(0);
  });
});

describe("API", () => {
  const auth = (): Record<string, string> => ({ authorization: `Bearer ${token}` });

  it("/api/check runs the read-only channel contract and never sends", async () => {
    const r = await send(srv, { path: "/api/check", headers: auth() });
    expect(r.status).toBe(200);
    const body = JSON.parse(r.body) as { results: { id: string; ok: boolean; skipped?: boolean }[] };
    expect(body.results.map((x) => x.id)).toContain("start-status");
    expect(tb.channel.sent).toHaveLength(0);
  });

  it("/api/update and /api/rollback pass on to the launcher; 503 when there is none", async () => {
    expect((await send(srv, { method: "POST", path: "/api/update", headers: auth() })).status).toBe(503);
    expect((await send(srv, { method: "POST", path: "/api/rollback", headers: auth() })).status).toBe(503);
    expect((await send(srv, { method: "GET", path: "/api/update", headers: auth() })).status).toBe(404);
  });
});

describe("pages", () => {
  beforeEach(login);

  it("the status page shows the lights in Vietnamese", async () => {
    const r = await get("/");
    expect(r.body).toContain("Zalo: đã kết nối");
    expect(r.body).toContain("Phiên bản 9.9.9-test");
    expect(r.body).toContain("AI: chưa có khoá");
    expect(r.body).toContain("Việc cần làm");
  });

  it("the status page lists open approvals, broadcasts in progress and a stop, and nothing when nothing waits", async () => {
    expect((await get("/")).body).toContain("Không có việc gì đang chờ");
    const s = tb.bot.services;
    s.asks.ask({ to: { threadId: "control" }, approver: { role: "bql" }, textVi: "Duyệt?", kind: "approval" });
    s.directory.upsertGroup({ zaloId: "g1", name: "Nhóm 1", memberCount: 3 });
    s.directory.upsertGroup({ zaloId: "g2", name: "Nhóm 2", memberCount: 3 });
    for (const g of ["g1", "g2"]) s.directory.classifyGroup(g, { kind: "main", classId: "B1.1", confidence: 1, evidence: { source: "person", detail: "test", at: tb.clock.now() } });
    s.broadcasts.create({ threadIds: ["g1", "g2"], message: { text: "Thử" }, requestedBy: "bql1", feature: "core-ask" });
    s.settings.setOverride("outbox", "paused", true, "bql1", "dừng gửi");
    const body = (await get("/")).body;
    expect(body).toContain("Đang chờ duyệt: #A1");
    expect(body).toContain("Đang gửi hàng loạt: 0/2 nhóm đã nhận");
    expect(body).toContain("Đang dừng gửi");
  });

  it("the settings page never contains a stored key's value, only whether it exists", async () => {
    await secrets.set("AI_GEMINI_KEY", SECRET_VALUE);
    await secrets.set("GITHUB_READ_TOKEN", SECRET_VALUE + "-gh", { expiresAt: "2027-03-01T16:59:59.000Z" });
    secrets.metas.set("SMTP_URL", { setAt: "2026-12-18T03:00:00.000Z", unreadable: true });
    const r = await get("/cai-dat");
    expect(r.status).toBe(200);
    expect(r.body).not.toContain(SECRET_VALUE);
    expect(r.body).toContain("đã có");
    expect(r.body).toContain("chưa có");
    expect(r.body).toContain("không đọc được");
    expect(r.body).toContain("hết hạn 2027-03-01");
  });

  it("puts the essential keys first and folds the optional ones (GitHub token included) under “Khoá khác”", async () => {
    const page = (await get("/cai-dat")).body;
    const other = /<details class="fold"><summary>Khoá khác \(không bắt buộc\)<\/summary>[\s\S]*?<\/details>/.exec(page)?.[0] ?? "";
    // The rare keys wait in the closed fold; the essential ones (Gemini, Telegram, remote check) are outside it.
    for (const name of ["GITHUB_READ_TOKEN", "AI_GROQ_KEY", "SMTP_URL", "GOOGLE_SA_JSON", "BACKUP_PASSPHRASE"]) expect(other).toContain(`value="${name}"`);
    for (const name of ["AI_GEMINI_KEY", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID", "HEALTHCHECK_URL"]) {
      expect(other).not.toContain(`value="${name}"`);
      expect(page).toContain(`value="${name}"`);
    }
    expect(other).toContain("Kho hiện là công khai: để trống.");
    // An unreadable key among them opens the fold, so the problem is not hidden.
    secrets.metas.set("SMTP_URL", { setAt: "2026-12-18T03:00:00.000Z", unreadable: true });
    expect((await get("/cai-dat")).body).toContain('<details class="fold" open><summary>Khoá khác (không bắt buộc) <span class="pill bad">có khoá không đọc được</span>');
    await secrets.set("GITHUB_READ_TOKEN", SECRET_VALUE);
    expect((await get("/cai-dat")).body).not.toContain(SECRET_VALUE);
  });

  it("makes the Zoom tool's key and shows it once; it is never typed", async () => {
    expect((await get("/cai-dat")).body).toContain('action="/cai-dat/khoa-diem-danh"');
    const made = await post("/cai-dat/khoa-diem-danh", {});
    const key = secrets.values.get("STAFF_RELAY_KEY") ?? "";
    expect(key).toMatch(/^[\w-]{43}$/);
    expect(made.body).toContain(`<code>${key}</code>`);
    const page = (await get("/cai-dat")).body;
    expect(page).not.toContain(key);
    expect(page).toContain("Tạo khoá mới (khoá cũ hết dùng)");
  });

  it("saving a key stores it, and neither the redirect nor the page after it shows the value", async () => {
    const r = await post("/cai-dat/khoa", { name: "GITHUB_READ_TOKEN", value: SECRET_VALUE, expiresAt: "2027-03-01" });
    expect(r.status).toBe(303);
    expect(r.body).not.toContain(SECRET_VALUE);
    expect(secrets.values.get("GITHUB_READ_TOKEN")).toBe(SECRET_VALUE);
    expect(secrets.metas.get("GITHUB_READ_TOKEN")?.expiresAt).toBe("2027-03-01T16:59:59.000Z");
    const page = await get("/cai-dat");
    expect(page.body).not.toContain(SECRET_VALUE);
    expect(page.body).toContain("Đã lưu");
    expect((await post("/cai-dat/khoa", { name: "NOT_A_KEY", value: "x" })).status).toBe(303);
    expect(secrets.values.has("NOT_A_KEY")).toBe(false);
  });

  it("refuses a Telegram token pasted into the Gemini row, and keeps the working key", async () => {
    await secrets.set("AI_GEMINI_KEY", "AIzaSyA-working-key-0123456789abcdef");
    await post("/cai-dat/khoa", { name: "AI_GEMINI_KEY", value: "123456789:AAH-abcdefghijklmnopqrstuvwxyz012" });
    expect(secrets.values.get("AI_GEMINI_KEY")).toBe("AIzaSyA-working-key-0123456789abcdef");
    const page = (await get("/cai-dat")).body;
    expect(page).toContain("Giá trị này giống mã bot Telegram, không phải khoá AI Gemini. Chưa lưu.");
    expect(page).not.toContain("123456789:AAH");
  });

  it("saving a Telegram key sends a real test at once and says whether it got through", async () => {
    const calls: (string | undefined)[] = [];
    tb.bot.services.alerts.sendTest = (only) => (calls.push(only), Promise.resolve([{ name: "telegram", result: "failed" as const, error: "Telegram answered HTTP 401" }]));
    await post("/cai-dat/khoa", { name: "TELEGRAM_CHAT_ID", value: "-1001234567890" });
    expect(calls).toEqual(["telegram"]);
    expect(secrets.values.get("TELEGRAM_CHAT_ID")).toBe("-1001234567890");
    expect((await get("/cai-dat")).body).toContain("Tin thử tới Telegram KHÔNG gửi được (Telegram answered HTTP 401)");
    tb.bot.services.alerts.sendTest = () => Promise.resolve([{ name: "telegram", result: "sent" as const }]);
    await post("/cai-dat/thu-bao-dong", {});
    expect((await get("/cai-dat")).body).toContain("Đã gửi tin thử tới Telegram.");
  });

  it("saving the remote check URL pings it once and shows the result, never the URL", async () => {
    const url = "https://hc-ping.com/0f3a2b1c-1111-2222-3333-444455556666";
    const pinged: string[] = [];
    deps.remotePing = (u) => (pinged.push(u), Promise.resolve({ ok: true }));
    await post("/cai-dat/khoa", { name: "HEALTHCHECK_URL", value: url });
    expect(pinged).toEqual([url]);
    const page = (await get("/cai-dat")).body;
    expect(page).toContain("Đã báo cho dịch vụ kiểm tra từ xa");
    expect(page).not.toContain(url);
  });

  it("the Telegram alert light: missing keys, failing, working", async () => {
    const light = async (): Promise<string> => (await get("/")).body.split("<li ").find((x) => x.includes("Báo động Telegram")) ?? "";
    expect(await light()).toMatch(/^class="light warn"[\s\S]*chưa cài/);
    await secrets.set("TELEGRAM_BOT_TOKEN", "123456789:AAH-abcdefghijklmnopqrstuvwxyz012");
    await secrets.set("TELEGRAM_CHAT_ID", "-100123");
    const at = tb.clock.now();
    tb.bot.services.alerts.sinkHealth = () => [{ name: "telegram", lastOkAt: undefined, lastError: { at, message: "Telegram answered HTTP 401" } }];
    expect(await light()).toMatch(/^class="light bad"[\s\S]*không gửi được/);
    tb.bot.services.alerts.sinkHealth = () => [{ name: "telegram", lastOkAt: at, lastError: undefined }];
    expect(await light()).toMatch(/^class="light ok"[\s\S]*đang chạy/);
  });

  it("a switch to tự động without the confirm step leaves the mode unchanged; with it, it is recorded as the admin page", async () => {
    const { modes } = tb.bot.services;
    const before = modes.get("echo");
    expect(before).toBe("shadow");
    const ask = await post("/tinh-nang/doi-che-do", { feature: "echo", mode: "auto" });
    expect(ask.status).toBe(200);
    expect(ask.body).toContain("tự động");
    expect(ask.body).toContain('name="confirm" value="yes"');
    expect(modes.get("echo")).toBe("shadow");
    expect((await post("/tinh-nang/doi-che-do", { feature: "echo", mode: "auto", confirm: "no" })).status).toBe(200);
    expect(modes.get("echo")).toBe("shadow");

    const done = await post("/tinh-nang/doi-che-do", { feature: "echo", mode: "auto", confirm: "yes" });
    expect(done.status).toBe(303);
    expect(modes.get("echo")).toBe("auto");
    const row = tb.bot.services.db.prepare("SELECT set_by FROM feature_modes WHERE feature = 'echo'").get() as { set_by: string };
    expect(row.set_by).toBe("admin-page");
  });

  it("other modes change at once; an unknown feature or mode is refused", async () => {
    expect((await post("/tinh-nang/doi-che-do", { feature: "echo", mode: "confirm" })).status).toBe(303);
    expect(tb.bot.services.modes.get("echo")).toBe("confirm");
    await post("/tinh-nang/doi-che-do", { feature: "echo", mode: "bogus" });
    await post("/tinh-nang/doi-che-do", { feature: "nope", mode: "off" });
    expect(tb.bot.services.modes.get("echo")).toBe("confirm");
    expect((await get("/tinh-nang")).body).toContain("Phản hồi thử");
  });

  it("escapes group names (a name with a script tag is shown as text)", async () => {
    tb.channel.groups = [{ id: "g1", name: "<script>alert(1)</script> & \"Lớp\"", memberCount: 3 }];
    const r = await get("/cai-dat");
    expect(r.body).not.toContain("<script>alert(1)");
    expect(r.body).toContain("&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;Lớp&quot;");
  });

  it("saves the pinned groups into machine.yaml, keeps the other keys and applies the control group at once", async () => {
    tb.channel.groups = [{ id: "g1", name: "Điều hành", memberCount: 3 }, { id: "g2", name: "Thử nghiệm", memberCount: 2 }];
    expect((await post("/cai-dat/nhom", { controlGroupId: "g1", testGroupId: "g1", typed: "THAY DOI" })).status).toBe(303);
    expect(readFileSync(join(tb.dir, "config", "machine.yaml"), "utf8")).toContain("control");
    await post("/cai-dat/nhom", { controlGroupId: "nope", testGroupId: "g2", typed: "THAY DOI" });
    expect(tb.bot.services.machine.controlGroupId).toBe("control");
    await post("/cai-dat/nhom", { controlGroupId: "g1", testGroupId: "g2", typed: "THAY DOI" });
    const yaml = readFileSync(join(tb.dir, "config", "machine.yaml"), "utf8");
    expect(yaml).toMatch(/controlGroupId: g1/);
    expect(yaml).toMatch(/testGroupId: g2/);
    expect(yaml).toMatch(/host: dev/);
    expect(existsSync(join(tb.dir, "config", "machine.yaml.tmp"))).toBe(false);
    expect(tb.bot.services.machine.controlGroupId).toBe("g1");
  });

  it("offers only groups that are no class, private or 1-1 group, with their kind and size, and refuses one posted anyway", async () => {
    const dir = tb.bot.services.directory;
    tb.channel.groups = [
      { id: "g1", name: "Điều hành", memberCount: 3 }, { id: "g2", name: "Testing ground", memberCount: 2 },
      { id: "g3", name: "B1.10 NHÓM CHÍNH", memberCount: 25 }, { id: "g4", name: "B1.10 - Phạm Minh Hiền", memberCount: 4 },
    ];
    const at = tb.clock.now();
    for (const g of tb.channel.groups) dir.upsertGroup({ zaloId: g.id, name: g.name, memberCount: g.memberCount });
    dir.classifyGroup("g3", { kind: "main", classId: "B1.10", confidence: 0.95, evidence: { source: "rule", detail: "t", at } });
    dir.classifyGroup("g4", { kind: "private", classId: "B1.10", confidence: 0.9, evidence: { source: "rule", detail: "t", at } });
    const page = (await get("/cai-dat")).body;
    expect(page).toContain("Điều hành (3 thành viên");
    expect(page).toContain("Testing ground (2 thành viên");
    expect(page).not.toContain('value="g3"');
    expect(page).not.toContain('value="g4"');
    await post("/cai-dat/nhom", { controlGroupId: "g3", testGroupId: "g2", typed: "THAY DOI" });
    expect(tb.bot.services.machine.controlGroupId).toBe("control");
    expect((await get("/cai-dat")).body).toContain("“B1.10 NHÓM CHÍNH” là nhóm lớp chính nên không chọn làm nhóm điều khiển hay nhóm thử nghiệm được");
  });

  it("on a fresh directory, neither offers nor saves a group whose name reads as a class main, private or 1-1 group", async () => {
    deps.recognizeKind = (name) => (/NHÓM CHÍNH/u.test(name) ? "main" : / - /u.test(name) ? "private" : /1-1/u.test(name) ? "one_to_one" : "unknown");
    tb.channel.groups = [
      { id: "g1", name: "Điều hành", memberCount: 3 }, { id: "g2", name: "Testing ground", memberCount: 2 },
      { id: "g3", name: "B1.10 NHÓM CHÍNH", memberCount: 25 }, { id: "g4", name: "B1.10 - Phạm Minh Hiền", memberCount: 4 },
      { id: "g5", name: "IELTS NGỌC ÁNH 1-1", memberCount: 2 },
    ];
    expect(tb.bot.services.directory.group("g3")).toBeNull();
    const page = (await get("/cai-dat")).body;
    expect(page).toContain('value="g1"');
    for (const id of ["g3", "g4", "g5"]) expect(page).not.toContain(`value="${id}"`);
    await post("/cai-dat/nhom", { controlGroupId: "g3", testGroupId: "g2", typed: "THAY DOI" });
    expect(tb.bot.services.machine.controlGroupId).toBe("control");
    expect((await get("/cai-dat")).body).toContain("“B1.10 NHÓM CHÍNH” là nhóm lớp chính nên không chọn làm nhóm điều khiển hay nhóm thử nghiệm được");
    await post("/cai-dat/nhom", { controlGroupId: "g1", testGroupId: "g4", typed: "THAY DOI" });
    expect(tb.bot.services.machine.testGroupId).not.toBe("g4");
  });

  it("asks for the confirm word before changing the groups, and names what it saved, applied at once", async () => {
    tb.channel.groups = [{ id: "g1", name: "Điều hành", memberCount: 3 }, { id: "g2", name: "Testing ground", memberCount: 2 }];
    await post("/cai-dat/nhom", { controlGroupId: "g1", testGroupId: "g2" });
    expect(tb.bot.services.machine.controlGroupId).toBe("control");
    expect((await get("/cai-dat")).body).toContain("chưa gõ đúng chữ xác nhận THAY DOI");
    await post("/cai-dat/nhom", { controlGroupId: "g1", testGroupId: "g2", typed: "change" });
    expect(tb.bot.services.machine.controlGroupId).toBe("g1");
    const page = (await get("/cai-dat")).body;
    expect(page).toContain("Đã lưu: nhóm điều khiển “Điều hành” (3 thành viên), nhóm thử nghiệm “Testing ground” (2 thành viên). Có hiệu lực ngay.");
    expect(page).not.toContain("khởi động lại");
  });

  it("names the administrators (from the control group or the archive) with the Zalo ID small, never the bare ID alone", async () => {
    tb.bot.services.machine.controlGroupId = "control";
    tb.channel.members.set("control", [{ id: "u1", displayName: "Cô Lan", isSelf: false }]);
    (tb.bot.services.machine as { admins: string[] }).admins = ["u1", "stranger-9"];
    const page = (await get("/cai-dat")).body;
    const admins = /<h3>Quản trị viên[\s\S]*?<\/ul>/.exec(page)?.[0] ?? "";
    expect(admins).toContain('<span class="person">Cô Lan<small>u1</small></span>');
    expect(admins).toContain('<span class="person">stranger-9 <small>(chưa biết tên)</small></span>');
    expect(admins).not.toContain("<li>u1</li>");
  });

  it("the Telegram light still says “working” after a test alert and a restart", async () => {
    const sink: AlertSink = { name: "telegram", minLevel: "warn", send: () => Promise.resolve("sent"), status: () => Promise.resolve("ok") };
    const fresh = (): Alerts => new Alerts({ events: { on: () => () => {} }, clock: tb.clock, db: tb.bot.services.db, log: { info() {}, warn() {}, error() {} }, sinks: [sink] });
    await secrets.set("TELEGRAM_BOT_TOKEN", "123456789:AAH-abcdefghijklmnopqrstuvwxyz012");
    await secrets.set("TELEGRAM_CHAT_ID", "-100123");
    Object.assign(tb.bot.services, { alerts: fresh() });
    const light = async (): Promise<string> => (await get("/")).body.split("<li ").find((x) => x.includes("Báo động Telegram")) ?? "";
    expect(await light()).toContain("chưa gửi lần nào");
    await post("/cai-dat/thu-bao-dong", {});
    expect(await light()).toMatch(/^class="light ok"[\s\S]*đang chạy/);
    // A restart starts with an empty memory: the recorded test is read back from the database.
    Object.assign(tb.bot.services, { alerts: fresh() });
    expect(await light()).toMatch(/^class="light ok"[\s\S]*đang chạy/);
  });

  it("lists everyone with the management role, in the control group or not, and lets the owner take it away", async () => {
    tb.channel.members.set("control", [{ id: "u1", displayName: "Cô Lan", isSelf: false }]);
    const dir = tb.bot.services.directory;
    dir.grantRole("u1", "bql");
    dir.grantRole("left-1", "bql");
    const page = (await get("/cai-dat")).body;
    expect(page).toContain("Cô Lan");
    expect(page).toContain("left-1");
    expect(page).toContain("không còn trong nhóm điều khiển");
    await post("/cai-dat/nguoi", { member: ["u1"], holder: ["left-1"], bql: ["u1"] });
    expect(dir.hasRole("u1", "bql")).toBe(true);
    expect(dir.hasRole("left-1", "bql")).toBe(false);
    // A holder outside the group can be unticked, never ticked back on from the page.
    await post("/cai-dat/nguoi", { member: ["u1"], holder: ["left-1"], bql: ["u1", "left-1"] });
    expect(dir.hasRole("left-1", "bql")).toBe(false);
  });

  it("names the management holders outside the new control group when the pin changes", async () => {
    tb.channel.groups = [{ id: "g1", name: "Điều hành mới", memberCount: 2 }];
    tb.channel.members.set("g1", [{ id: "u1", displayName: "Cô Lan", isSelf: false }]);
    const dir = tb.bot.services.directory;
    dir.grantRole("u1", "bql");
    dir.grantRole("p-old", "bql");
    await post("/cai-dat/nhom", { controlGroupId: "g1", testGroupId: "", typed: "THAY DOI" });
    const page = (await get("/cai-dat")).body;
    expect(page).toContain("1 người có quyền ban quản lý nhưng không ở nhóm điều khiển mới: p-old.");
  });

  it("marks one ticked person as the owner, and takes the mark away with the management role", async () => {
    tb.channel.members.set("control", [{ id: "u1", displayName: "Cô Lan", isSelf: false }, { id: "u2", displayName: "Thầy Nam", isSelf: false }]);
    const dir = tb.bot.services.directory;
    await post("/cai-dat/nguoi", { member: ["u1", "u2"], bql: ["u1", "u2"], owner: "u1" });
    expect([dir.hasRole("u1", "owner"), dir.hasRole("u2", "owner")]).toEqual([true, false]);
    await post("/cai-dat/nguoi", { member: ["u1", "u2"], bql: ["u1", "u2"], owner: "u2" });
    expect([dir.hasRole("u1", "owner"), dir.hasRole("u2", "owner")]).toEqual([false, true]);
    await post("/cai-dat/nguoi", { member: ["u1", "u2"], bql: ["u1"], owner: "u2" });
    expect([dir.hasRole("u2", "bql"), dir.hasRole("u2", "owner")]).toEqual([false, false]);
  });

  it("stops everything Vinh writes with one button, and lets him write again", async () => {
    const paused = () => tb.bot.services.settings.effective<{ paused: boolean }>("outbox").paused;
    expect((await get("/")).body).toContain("/dung-gui");
    await post("/dung-gui", {});
    expect(paused()).toBe(true);
    expect((await get("/")).body).toContain("/gui-lai");
    await post("/gui-lai", {});
    expect(paused()).toBe(false);
  });

  it("ticks bql only for members of the control group and never touches anyone else", async () => {
    tb.channel.members.set("control", [
      { id: "u1", displayName: "Cô Lan", isSelf: false },
      { id: "u2", displayName: "Thầy Nam", isSelf: false },
      { id: "bot", displayName: "Linglot", isSelf: true },
    ]);
    tb.bot.services.directory.grantRole("outsider", "bql");
    expect((await get("/cai-dat")).body).toContain("Cô Lan");
    await post("/cai-dat/nguoi", { member: ["u1", "u2", "outsider"], bql: ["u1", "outsider"] });
    const dir = tb.bot.services.directory;
    expect(dir.hasRole("u1", "bql")).toBe(true);
    expect(dir.hasRole("u2", "bql")).toBe(false);
    await post("/cai-dat/nguoi", { member: ["u1", "u2"], bql: ["u2"] });
    expect(dir.hasRole("u1", "bql")).toBe(false);
    expect(dir.hasRole("u2", "bql")).toBe(true);
    expect(dir.hasRole("outsider", "bql")).toBe(true);
  });

  it("resets an override by its field's edit class: typed word for limits, never for Tri's settings, always audited", async () => {
    const s = tb.bot.services.settings;
    s.setOverride("outbox", "globalPerDay", 1200, "person:x", "thử");
    s.setOverride("archive", "familyText", true, "tri", "đã báo phụ huynh");
    s.setOverride("outbox", "splitAtCharacters", 1500, "tri", "thử");
    s.setOverride("updates", "autoAt", "04:00", "admin-page", "thử");
    const page = (await get("/cai-dat")).body;
    expect(page).toContain("Hàng đợi gửi tin: Số tin tối đa mỗi ngày (tất cả nhóm)");
    // readonly and hidden fields: no reset button, only the note
    expect(page).toMatch(/Lưu trữ tin nhắn: Lưu nội dung[\s\S]*?<td><small>Mục này Tri đổi\.<\/small><\/td>/);
    expect(page).toMatch(/outbox\.splitAtCharacters[\s\S]*?<td><small>Mục này Tri đổi\.<\/small><\/td>/);
    for (const [scope, path] of [["archive", "familyText"], ["outbox", "splitAtCharacters"]] as const) {
      await post("/cai-dat/dat-lai", { scope, path, classId: "", typed: "THAY DOI" });
    }
    expect((await get("/cai-dat")).body).toContain("Mục này Tri đổi: “outbox.splitAtCharacters” chưa được đặt lại.");
    await post("/cai-dat/dat-lai", { scope: "outbox", path: "globalPerDay", classId: "" });
    expect(s.overrides().map((o) => o.path).sort()).toEqual(["autoAt", "familyText", "globalPerDay", "splitAtCharacters"]);
    await post("/cai-dat/dat-lai", { scope: "outbox", path: "globalPerDay", classId: "", typed: "thay doi" });
    await post("/cai-dat/dat-lai", { scope: "updates", path: "autoAt", classId: "" });
    expect(s.overrides().map((o) => o.path).sort()).toEqual(["familyText", "splitAtCharacters"]);
    const audit = new AuditLog(tb.bot.services.db).list({ action: "settings.change" }).map((r) => [r.actor, r.args]);
    expect(audit).toEqual([
      ["admin-page", { scope: "updates", path: "autoAt", old: "04:00", new: null }],
      ["admin-page", { scope: "outbox", path: "globalPerDay", old: 1200, new: null }],
    ]);
  });

  it("lets Tri's command line reset any override through the API, audited as cli", async () => {
    tb.bot.services.settings.setOverride("archive", "familyText", true, "tri", "đã báo phụ huynh");
    const call = (body: string): Promise<Res> => send(srv, { method: "POST", path: "/api/settings/reset", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body });
    expect((await send(srv, { method: "POST", path: "/api/settings/reset", headers: { cookie }, body: "{}" })).status).toBe(401);
    expect((await call("{bad")).status).toBe(400);
    expect((await call(JSON.stringify({ scope: "archive", path: "nope" }))).status).toBe(404);
    const ok = await call(JSON.stringify({ scope: "archive", path: "familyText" }));
    expect(ok.status).toBe(200);
    expect(JSON.parse(ok.body)).toEqual({ ok: true, old: true });
    expect(tb.bot.services.settings.overrides()).toEqual([]);
    expect(new AuditLog(tb.bot.services.db).list({ action: "settings.change" }).map((r) => [r.actor, r.args])).toEqual([["cli", { scope: "archive", path: "familyText", old: true, new: null }]]);
  });

  it("shows the QR as a data URL while sign-in is needed, and says so when connected", async () => {
    expect((await get("/zalo")).body).toContain("Đã đăng nhập");
    await srv.close();
    await start({ connected: false, needsQr: true });
    await login();
    const wait = await get("/zalo");
    expect(wait.body).toContain("Đang chờ mã QR");
    qr.set(Buffer.from("PNGDATA"));
    const r = await get("/zalo");
    expect(r.body).toContain(`src="data:image/png;base64,${Buffer.from("PNGDATA").toString("base64")}"`);
    expect(r.body).toContain('data-refresh="5"');
    expect(r.body).toContain("Cần quét mã QR");
    expect((await get("/static/admin.js")).body).toContain("location.reload");
  });

  it("the maintenance page asks to confirm a rollback and reports when no launcher is attached", async () => {
    const m = await get("/bao-tri");
    expect(m.body).toContain("Không nối được với trình cập nhật");
    expect(m.body).toContain('<h2 id="bao-loi">Báo lỗi cho Tri</h2>'); // the installer's "Báo lỗi cho Tri" shortcut opens /bao-tri#bao-loi
    const ask = await post("/bao-tri/quay-lai", {});
    expect(ask.status).toBe(200);
    expect(ask.body).toContain("Quay lại bản trước?");
  });

  it("restore and move need the typed confirmation and only accept files listed in data/backups", async () => {
    const calls: string[] = [];
    deps.restore = (f) => (calls.push(`restore:${f}`), Promise.resolve());
    deps.move = (p) => (calls.push(`move:${p.length}`), Promise.resolve(join(tb.dir, "backups", "move.lglbk")));
    mkdirSync(join(tb.dir, "backups"), { recursive: true });
    writeFileSync(join(tb.dir, "backups", "a.tar.gz"), "x");
    await post("/bao-tri/khoi-phuc", { file: "a.tar.gz", typed: "" });
    await post("/bao-tri/khoi-phuc", { file: "../config/machine.yaml", typed: "KHOI PHUC" });
    await post("/bao-tri/khoi-phuc", { file: "..\\config\\machine.yaml", typed: "KHOI PHUC" });
    await post("/bao-tri/chuyen-may", { passphrase: "matkhau-dai-123", passphrase2: "matkhau-dai-123", typed: "" });
    await post("/bao-tri/chuyen-may", { passphrase: "ngan", passphrase2: "ngan", typed: "CHUYEN MAY" });
    await post("/bao-tri/chuyen-may", { passphrase: "matkhau-dai-123", passphrase2: "khac-hoan-toan", typed: "CHUYEN MAY" });
    expect(calls).toEqual([]);
    await post("/bao-tri/khoi-phuc", { file: "a.tar.gz", typed: "khoi phuc" });
    await post("/bao-tri/chuyen-may", { passphrase: "matkhau-dai-123", passphrase2: "matkhau-dai-123", typed: "CHUYỂN MÁY" });
    expect(calls).toEqual(["restore:a.tar.gz", "move:15"]);
  });

  it("after a failed restore, never preselects the copy kept before it, and the failure page names the file to choose again", async () => {
    mkdirSync(join(tb.dir, "backups"), { recursive: true });
    writeFileSync(join(tb.dir, "backups", "move.lglbk"), "x");
    utimesSync(join(tb.dir, "backups", "move.lglbk"), new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    writeFileSync(join(tb.dir, "backups", "linglot-truoc-khoi-phuc-20261219-0830.tar.gz"), "x");
    deps.restore = async () => {
      await tb.bot.stop();
      throw new Error("wrong passphrase");
    };
    const page = (await get("/bao-tri")).body;
    const select = page.slice(page.indexOf('<select id="restoreFile"'), page.indexOf("</select>", page.indexOf('<select id="restoreFile"')));
    expect(select).toMatch(/<option value="move\.lglbk" selected>/u);
    expect(select).not.toMatch(/linglot-truoc-khoi-phuc-[^"]*" selected/u);
    expect(select.indexOf("move.lglbk")).toBeLessThan(select.indexOf("linglot-truoc-khoi-phuc-"));
    const failed = await post("/bao-tri/khoi-phuc", { file: "move.lglbk", passphrase: "sai-mat-khau", typed: "KHOI PHUC" });
    expect(failed.body).toContain("chọn lại tệp move.lglbk");
  });

  it("two presses of Restore or Move while one runs call it once and tell the second to wait", async () => {
    await login();
    const calls: string[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    deps.restore = async (f) => { calls.push(`restore:${f}`); await gate; };
    deps.move = async (p) => { calls.push(`move:${p.length}`); await gate; return join(tb.dir, "backups", "move.lglbk"); };
    mkdirSync(join(tb.dir, "backups"), { recursive: true });
    writeFileSync(join(tb.dir, "backups", "a.tar.gz"), "x");
    const first = post("/bao-tri/khoi-phuc", { file: "a.tar.gz", typed: "KHOI PHUC" });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const again = await post("/bao-tri/khoi-phuc", { file: "a.tar.gz", typed: "KHOI PHUC" });
    const move = await post("/bao-tri/chuyen-may", { passphrase: "matkhau-dai-123", passphrase2: "matkhau-dai-123", typed: "CHUYEN MAY" });
    expect([again.status, move.status]).toEqual([409, 409]);
    expect(again.body).toContain("đừng bấm lại");
    release();
    expect((await first).status).toBe(200);
    expect(calls).toEqual(["restore:a.tar.gz"]);
    // The forms disable their button on submit.
    expect((await get("/bao-tri")).body).toContain('action="/bao-tri/khoi-phuc" data-once');
  });
});

describe("Zalo sign-in again and Vietnamese reasons", () => {
  beforeEach(async () => {
    tb.channel.signInLimit = new SignInLimit({ file: signInLimitFile(tb.dir), clock: tb.clock });
    await login();
  });

  it("no page shows a channel reason in English: every reason code maps to Vietnamese", async () => {
    const reasons = [...Object.values(CHANNEL_REASONS), "disconnected (1006)", "some new english reason"];
    for (const reason of reasons) {
      for (const needsQr of [false, true]) {
        await srv.close();
        await start({ connected: false, needsQr, reason });
        await login();
        for (const path of ["/", "/zalo"]) {
          const body = (await get(path)).body;
          expect(body, `${path} ${reason}`).not.toContain(reason);
          // (bilingual lines, e.g. "Zalo sign-in is stuck", are meant; raw codes never are)
          expect(body).not.toMatch(/\b(reconnecting|connecting|another session|disconnected)\b/);
        }
      }
    }
    const api = await send(srv, { path: "/api/status", headers: { authorization: `Bearer ${token}` } });
    expect(api.body).toContain("some new english reason"); // the API (for Tri and the launcher) keeps the code
  });

  it("offers “Đăng nhập lại” after a takeover stop; one press starts one fresh QR sign-in", async () => {
    expect((await get("/zalo")).body).not.toContain("Đăng nhập lại</button>");
    expect((await post("/zalo/dang-nhap-lai", {})).status).toBe(303);
    expect(tb.channel.signIns).toBe(0); // connected: refused
    tb.channel.takeover();
    tb.channel.takeover();
    expect(tb.channel.status().reason).toBe("another session");
    const page = await get("/zalo");
    expect(page.body).toContain("Đăng nhập lại</button>");
    expect(page.body).toContain("Tài khoản Zalo của bot đang được dùng ở nơi khác");
    expect((await post("/zalo/dang-nhap-lai", {}, false)).status).toBe(403);
    expect(tb.channel.signIns).toBe(0);
    qr.set(Buffer.from("OLD"));
    expect((await post("/zalo/dang-nhap-lai", {})).status).toBe(303);
    expect(tb.channel.signIns).toBe(1);
    expect(qr.latest()).toBeUndefined(); // the old code is gone
    const after = await get("/zalo");
    expect(after.body).toContain("Đã bắt đầu đăng nhập lại");
    expect(after.body).toContain("Đang chờ mã QR");
  });

  it("counts only new QR codes (1 per 2 minutes, 5 per hour, across a restart); the saved session is tried first and never counted", async () => {
    tb.channel.takeover();
    tb.channel.takeover();
    await post("/zalo/dang-nhap-lai", {});
    expect(tb.channel.signIns).toBe(1);
    tb.channel.expireQr();
    await post("/zalo/dang-nhap-lai", {}); // a second QR this soon: the channel waits
    expect(tb.channel.signIns).toBe(1);
    expect(tb.channel.status().reason).toBe("waiting before the next sign-in");
    const page = await get("/zalo");
    expect(page.body).toContain("bot vừa tạo mã QR gần đây nên phải chờ");
    expect(page.body).toMatch(/Bot vừa đăng nhập nhiều lần nên chờ tới \d\d:\d\d mới tạo mã QR mới/);
    // a restart of the admin page (and of the bot) does not reset the count
    await srv.close();
    await start();
    await login();
    tb.channel.expireQr();
    expect((await get("/zalo")).body).toMatch(/nếu cần mã QR mới, bot vừa tạo mã gần đây nên phải chờ tới \d\d:\d\d/i);
    // the saved session works again: no QR, nothing counted
    tb.channel.sessionWorks = true;
    await post("/zalo/dang-nhap-lai", {});
    expect(tb.channel.status().connected).toBe(true);
    expect(tb.channel.sessionSignIns).toBe(1);
    expect(tb.channel.signIns).toBe(1);
    expect((await get("/zalo")).body).toContain("Đã kết nối.");
  });

  it("offers the button once the channel gave up reconnecting, and shows only the wait while over the sign-in limit", async () => {
    tb.channel.disconnect();
    tb.channel.giveUpReconnecting();
    const page = await get("/zalo");
    expect(page.body).toContain("Bot đã tự kết nối lại nhiều lần mà không được.");
    expect(page.body).toContain("Đăng nhập lại</button>");
    expect(page.body).toContain("Quét mã QR mới</button>");
    tb.channel.retrying(); // a slow background try: no button meanwhile
    expect((await get("/zalo")).body).not.toContain("Đăng nhập lại</button>");
    tb.channel.giveUpReconnecting();
    // the channel is over its limit: it waits and says until when
    const wait = new SignInLimit({ file: signInLimitFile(tb.dir), clock: tb.clock });
    for (let i = 0; i < 5; i++) wait.record();
    qr.set(Buffer.from("OLDCODE"));
    await post("/zalo/dang-nhap-lai", {});
    expect(tb.channel.status().reason).toBe("waiting before the next sign-in");
    const w = await get("/zalo");
    expect(w.body).toMatch(/Bot vừa đăng nhập nhiều lần nên chờ tới \d\d:\d\d mới tạo mã QR mới/);
    expect(w.body).not.toContain("Đang chờ mã QR");
    expect(w.body).not.toContain("data:image/png");
  });

  it("offline: says it waits for the network, and offers the person's own way to a QR, which the limit counts", async () => {
    tb.channel.offline = true;
    tb.channel.goOffline();
    const page = await get("/zalo");
    expect(page.body).toContain("Chưa có mạng, bot đang chờ mạng.");
    expect(page.body).toContain("Quét mã QR mới</button>");
    await post("/zalo/dang-nhap-lai", {});
    expect((await get("/zalo")).body).toContain("Chưa có mạng, bot sẽ tự thử lại.");
    expect(tb.channel.signIns).toBe(0);
    expect((await post("/zalo/quet-qr", {}, false)).status).toBe(403);
    await post("/zalo/quet-qr", {});
    expect(tb.channel.signIns).toBe(1);
    expect((await get("/zalo")).body).toContain("Đang tạo mã QR mới.");
    expect((await get("/zalo")).body).not.toContain("Quét mã QR mới</button>"); // a code is live
    await post("/zalo/quet-qr", {});
    expect(tb.channel.signIns).toBe(1);
    // while a login runs the button is hidden and a post is refused
    tb.channel.expireQr();
    tb.channel.retrying();
    expect((await get("/zalo")).body).not.toContain("Quét mã QR mới</button>");
    await post("/zalo/quet-qr", {});
    expect(tb.channel.signIns).toBe(1);
    expect((await get("/zalo")).body).toContain("Bot đang đăng nhập, cô chờ một chút.");
  });

  it("offers nothing while the channel reconnects by itself or a QR code is live, and says to wait", async () => {
    tb.channel.disconnect();
    tb.channel.takeover(); // first takeover: the channel reconnects by itself
    expect(tb.channel.status().reason).toBe("reconnecting");
    const page = await get("/zalo");
    expect(page.body).not.toContain("Đăng nhập lại</button>");
    expect(page.body).toContain("Bot đang tự kết nối lại, cô chờ vài phút.");
    await post("/zalo/dang-nhap-lai", {});
    expect(tb.channel.signIns).toBe(0);
    expect((await get("/zalo")).body).toContain("Bot đang tự kết nối lại, cô chờ vài phút.");
    tb.channel.takeover(); // second within 10 minutes: stopped
    await post("/zalo/dang-nhap-lai", {});
    expect(tb.channel.signIns).toBe(1);
    await tb.clock.advance(3 * 60_000);
    await post("/zalo/dang-nhap-lai", {});
    expect(tb.channel.signIns).toBe(1); // the QR code is live
    expect((await get("/zalo")).body).toContain("Mã QR đang hiện ở trang Zalo, cô quét mã đó.");
  });
});


describe("editing setting values", () => {
  beforeEach(login);
  const history = (): { actor: string; args: unknown }[] => new AuditLog(tb.bot.services.db).list({ action: "settings.change" }).map((r) => ({ actor: r.actor, args: r.args }));
  const eff = <T>(scope: string): T => tb.bot.services.settings.effective<T>(scope);

  it("shows only labelled settings, in Vietnamese, with an editor that fits the kind and never a stored key", async () => {
    await secrets.set("AI_GEMINI_KEY", SECRET_VALUE);
    const r = await get("/cai-dat");
    expect(r.body).toContain("Sửa cài đặt");
    expect(r.body).toMatch(/Giờ tự cập nhật \(giờ Việt Nam\)<\/td>\s*<td><form[\s\S]*?<input type="time" name="value" value="03:00"/);
    expect(r.body).toMatch(/Số tin tối đa mỗi ngày \(tất cả nhóm\)<\/td>\s*<td><form[\s\S]*?<input type="number" name="value" value="3000"[\s\S]*?Gõ chữ THAY DOI/);
    expect(r.body).toMatch(/Lưu nội dung tin nhắn của phụ huynh[^<]*<\/td>\s*<td><code>tắt<\/code><br><small>Chỉ xem/);
    expect(r.body).not.toContain("<code>globalPerDay</code>");
    expect(r.body).not.toContain("splitAtCharacters"); // unlabelled: not shown at all
    expect(r.body).not.toContain(SECRET_VALUE);
  });

  it("saves a freely editable value, records who, when, old and new, and shows it in Vietnamese in the history", async () => {
    expect((await post("/cai-dat/sua", { scope: "updates", path: "autoAt", value: "04:00" })).status).toBe(303);
    expect(eff<{ autoAt: string }>("updates").autoAt).toBe("04:00");
    await post("/cai-dat/sua", { scope: "commands", path: "approvalHours", value: "12" });
    expect(eff<{ approvalHours: number }>("commands").approvalHours).toBe(12);
    expect(history().at(-1)).toEqual({ actor: "admin-page", args: { scope: "updates", path: "autoAt", old: "03:00", new: "04:00" } });
    const page = await get("/cai-dat");
    expect(page.body).toContain("Đã lưu “Lệnh và duyệt: Một yêu cầu duyệt còn hiệu lực trong (giờ)”.");
    expect(page.body).toMatch(/Tự cập nhật: Giờ tự cập nhật \(giờ Việt Nam\)<\/td><td><code>03:00<\/code> → <code>04:00<\/code>/);
    await post("/cai-dat/dat-lai", { scope: "updates", path: "autoAt", classId: "" });
    expect(history()[0]).toEqual({ actor: "admin-page", args: { scope: "updates", path: "autoAt", old: "04:00", new: null } });
  });

  it("needs the typed word THAY DOI for rate limits and quiet hours, and the outbox schema keeps them in bounds", async () => {
    await post("/cai-dat/sua", { scope: "outbox", path: "globalPerDay", value: "1200" });
    expect(eff<{ globalPerDay: number }>("outbox").globalPerDay).toBe(3000);
    expect((await get("/cai-dat")).body).toContain("chưa gõ đúng chữ xác nhận THAY DOI");
    await post("/cai-dat/sua", { scope: "outbox", path: "globalPerDay", value: "6000", typed: "THAY DOI" });
    await post("/cai-dat/sua", { scope: "outbox", path: "threadSpacingSeconds", value: "0", typed: "THAY DOI" });
    await post("/cai-dat/sua", { scope: "outbox", path: "quietEnd", value: "25:00", typed: "THAY DOI" });
    await post("/cai-dat/sua", { scope: "outbox", path: "jitterMinSeconds", value: "9", typed: "THAY DOI" });
    expect(tb.bot.services.settings.overrides()).toEqual([]);
    await post("/cai-dat/sua", { scope: "outbox", path: "globalPerDay", value: "1200", typed: "thay đổi" });
    expect(eff<{ globalPerDay: number }>("outbox").globalPerDay).toBe(1200);
  });

  it("refuses read-only, unlabelled and unknown settings and bad values, changing nothing", async () => {
    for (const [scope, path, value] of [
      ["archive", "familyText", "true"],
      ["pipeline", "names", '["linglot"]'],
      ["pipeline", "replyKinds", '["control"]'],
      ["outbox", "staffRoles", '["admin"]'],
      ["outbox", "splitAtCharacters", "2000"],
      ["updates", "autoAt", "25:00"],
      ["commands", "approvalHours", "abc"],
      ["nope", "x", "1"],
    ] as const) {
      expect((await post("/cai-dat/sua", { scope, path, value, typed: "THAY DOI" })).status).toBe(303);
    }
    expect(eff<{ familyText: boolean }>("archive").familyText).toBe(false);
    expect(tb.bot.services.settings.overrides()).toEqual([]);
    expect(history()).toEqual([]);
    const page = await get("/cai-dat");
    expect(page.body).toContain("cài đặt này chỉ xem trên trang; nhờ Tri đổi");
  });
});

describe("automatic update switch", () => {
  beforeEach(login);

  it("shows the daily time and pauses and resumes the automatic update, with an audit row", async () => {
    const page = await get("/bao-tri");
    // The state is one whole text, never a word slotted into a sentence: a reader that drops inline markup still sees it.
    expect(page.body).toContain('<span class="pill ok">Tự cập nhật: đang bật</span>');
    expect(page.body).toContain("Mỗi ngày lúc 03:00");
    expect(page.body).not.toMatch(/Tự cập nhật: <|Tự cập nhật: \./u);
    expect((await post("/bao-tri/tu-cap-nhat", { auto: "off" })).status).toBe(303);
    const s = tb.bot.services.settings;
    expect(s.effective<{ auto: boolean }>("updates").auto).toBe(false);
    expect((await get("/bao-tri")).body).toContain('<span class="pill warn">Tự cập nhật: đang tạm dừng</span>');
    expect(new AuditLog(tb.bot.services.db).list({ action: "settings.change" }).map((r) => r.args)).toEqual([{ scope: "updates", path: "auto", old: true, new: false }]);
    await post("/bao-tri/tu-cap-nhat", { auto: "on" });
    expect(s.effective<{ auto: boolean }>("updates").auto).toBe(true);
    await post("/bao-tri/tu-cap-nhat", { auto: "maybe" });
    expect(s.effective<{ auto: boolean }>("updates").auto).toBe(true);
  });
});

describe("paused jobs", () => {
  beforeEach(login);

  it("lists a paused job with its reason and “Chạy lại” turns it back on", async () => {
    const { scheduler } = tb.bot.services;
    const key = scheduler.list().find((j) => j.key.includes("purge"))?.key ?? "";
    expect(key).not.toBe("");
    expect((await get("/bao-tri")).body).toContain("Không có công việc nào bị tạm dừng.");
    scheduler.pause(key, "Lỗi 3 lần liên tiếp: TypeError: cannot read x of undefined");
    const page = await get("/bao-tri");
    expect(page.body).toContain("Công việc bị tạm dừng");
    expect(page.body).toContain("<td>Lỗi 3 lần liên tiếp (chi tiết trong nhật ký và gói báo lỗi)</td>");
    expect(page.body).not.toContain("TypeError");
    expect(page.body).toContain("Chạy lại</button>");
    expect((await post("/bao-tri/chay-lai", { key: "not-a-job" })).status).toBe(303);
    expect(scheduler.list().find((j) => j.key === key)?.pausedReason).not.toBeNull();
    expect((await post("/bao-tri/chay-lai", { key })).status).toBe(303);
    const row = scheduler.list().find((j) => j.key === key);
    expect(row?.pausedReason).toBeNull();
    expect(row?.consecutiveFailures).toBe(0);
    expect((await get("/bao-tri")).body).toContain("Đã bật lại công việc");
  });
});

describe("support bundle", () => {
  function readZip(buf: Buffer): Map<string, Buffer> {
    const out = new Map<string, Buffer>();
    const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    const count = buf.readUInt16LE(end + 10);
    let p = buf.readUInt32LE(end + 16);
    for (let i = 0; i < count; i++) {
      const method = buf.readUInt16LE(p + 10);
      const size = buf.readUInt32LE(p + 20);
      const nameLen = buf.readUInt16LE(p + 28);
      const local = buf.readUInt32LE(p + 42);
      const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
      const start = local + 30 + buf.readUInt16LE(local + 26);
      expect(method).toBe(8);
      out.set(name, inflateRawSync(buf.subarray(start, start + size)));
      p += 46 + nameLen;
    }
    return out;
  }

  it("holds the last 3 days of logs, health.json and the doctor output, and nothing secret", () => {
    const dir = tb.dir;
    mkdirSync(join(dir, "logs"), { recursive: true });
    // the test clock is Monday 2026-12-21, Vietnam time
    for (const d of ["2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21"]) writeFileSync(join(dir, "logs", `bot-${d}.log`), `log ${d}\n`);
    writeFileSync(join(dir, "logs", "notes.txt"), "not a log");
    mkdirSync(join(dir, "config"), { recursive: true });
    writeFileSync(join(dir, "config", "secrets.enc"), "SECRET");
    const r = buildSupportZip({ dataDir: dir, clock: tb.clock, version: "1.2.3", doctor: [{ status: "warn", textVi: "Chưa có khoá AI.", fixVi: "Nhập khoá." }] });
    const files = readZip(readFileSync(r.file));
    expect([...files.keys()].sort()).toEqual(["doctor.txt", "health.json", "logs/bot-2026-12-19.log", "logs/bot-2026-12-20.log", "logs/bot-2026-12-21.log", "thong-tin.txt"]);
    expect(files.get("doctor.txt")?.toString()).toContain("Chưa có khoá AI.");
    expect(files.get("logs/bot-2026-12-20.log")?.toString()).toBe("log 2026-12-20\n");
    for (const content of files.values()) expect(content.toString()).not.toContain("SECRET");
    expect(r.file).toContain(join(dir, "support"));
  });

  it("the button saves the bundle under data/support and e-mails it when e-mail is set up", async () => {
    await login();
    const mails: string[] = [];
    deps.sendSupport = (m) => (mails.push(m.file), Promise.resolve("sent"));
    expect((await post("/bao-tri/bao-loi", {})).status).toBe(303);
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatch(/support[\\/]linglot-bao-loi-.*\.zip$/);
    expect(existsSync(mails[0] ?? "")).toBe(true);
    expect((await get("/bao-tri")).body).toContain("Đã gửi gói báo lỗi");
    deps.sendSupport = undefined as never;
    delete (deps as { sendSupport?: unknown }).sendSupport;
    await post("/bao-tri/bao-loi", {});
    expect((await get("/bao-tri")).body).toContain("Chưa cài e-mail");
  });
});

describe("downloads (support bundle)", () => {
  beforeEach(login);

  const download = (path: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; bytes: Buffer }> =>
    new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port: srv.port, path, headers: { host: `127.0.0.1:${srv.port}`, cookie } }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, bytes: Buffer.concat(chunks) }));
      });
      req.on("error", reject);
      req.end();
    });

  it("offers the newest support bundle as an attachment, with its size, and nothing secret inside", async () => {
    await secrets.set("AI_GEMINI_KEY", SECRET_VALUE);
    expect((await download("/bao-tri/bao-loi/tai-ve")).status).toBe(404);
    expect((await get("/bao-tri")).body).toContain("Chưa có gói báo lỗi nào.");
    await post("/bao-tri/bao-loi", {});
    await tb.clock.advance(60_000);
    await post("/bao-tri/bao-loi", {});
    const page = await get("/bao-tri");
    expect(page.body).toContain("Tải gói báo lỗi về");
    expect(page.body).toContain("gửi tệp này cho Tri qua Zalo");
    expect(page.body).toMatch(/Gói gần nhất: <strong>linglot-bao-loi-\d{8}T\d{6}\.zip<\/strong> \(\d+ KB/);
    const newest = readdirSync(join(tb.dir, "support")).sort().at(-1) ?? "";
    const r = await download("/bao-tri/bao-loi/tai-ve");
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toBe("application/zip");
    expect(r.headers["content-disposition"]).toBe(`attachment; filename="${newest}"`);
    expect(r.bytes.equals(readFileSync(join(tb.dir, "support", newest)))).toBe(true);
    const text = r.bytes.toString("latin1");
    expect(text).not.toContain(token);
    expect(text).not.toContain(SECRET_VALUE);
  });

  it("refuses the download without the cookie or with a foreign Host", async () => {
    await post("/bao-tri/bao-loi", {});
    expect((await send(srv, { path: "/bao-tri/bao-loi/tai-ve" })).status).toBe(401);
    expect((await send(srv, { path: "/bao-tri/bao-loi/tai-ve", host: `evil.example:${srv.port}`, headers: { cookie } })).status).toBe(403);
  });
});

describe("machine move: download on the old machine, upload on the new one", () => {
  beforeEach(login);

  const rawPost = (path: string, body: Buffer, headers: Record<string, string>): Promise<Res> =>
    send(srv, { method: "POST", path, headers: { cookie, "content-type": "application/octet-stream", ...headers }, body: body as unknown as string });
  const moveFile = Buffer.concat([Buffer.from("LGLBK1"), Buffer.alloc(4096, 7)]);

  it("after a move the page serves only the move file and the stop button; nothing else touches the bot", async () => {
    const finished: string[] = [];
    deps.finishMove = () => (finished.push("stop"), Promise.resolve());
    mkdirSync(join(tb.dir, "backups"), { recursive: true });
    writeFileSync(join(tb.dir, "backups", "linglot-move-20261218T020000.lglbk"), moveFile);
    writeFileSync(join(tb.dir, "MOVED.txt"), "đã chuyển");
    // Marked moved but the bot still runs: no move file is handed out.
    const early = await get("/");
    expect(early.body).toContain("Bot trên máy này vẫn đang chạy");
    expect(early.body).not.toContain("Tải tệp chuyển máy về");
    expect((await get("/bao-tri/tep-chuyen-may/tai-ve")).status).toBe(409);
    await tb.bot.stop();
    for (const path of ["/", "/cai-dat", "/zalo", "/bao-tri"]) {
      const r = await get(path);
      expect(r.status, path).toBe(200);
      expect(r.body).toContain("Đã tạo tệp chuyển máy");
      expect(r.body).toContain("Tải tệp chuyển máy về");
      expect(r.body).toContain("<strong>linglot-move-20261218T020000.lglbk</strong> (5 KB");
      expect(r.body).toContain("Tắt hẳn bot trên máy này");
    }
    const dl = await new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; bytes: Buffer }>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port: srv.port, path: "/bao-tri/tep-chuyen-may/tai-ve", headers: { host: `127.0.0.1:${srv.port}`, cookie } }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, bytes: Buffer.concat(chunks) }));
      });
      req.on("error", reject);
      req.end();
    });
    expect(dl.status).toBe(200);
    expect(dl.headers["content-disposition"]).toBe('attachment; filename="linglot-move-20261218T020000.lglbk"');
    expect(dl.bytes.equals(moveFile)).toBe(true);
    expect((await post("/bao-tri/sao-luu", {})).status).toBe(409);
    expect(backups).toHaveLength(0);
    expect((await send(srv, { path: "/api/status", headers: { authorization: `Bearer ${token}` } })).status).toBe(503);
    expect((await post("/bao-tri/tat-han", {}, false)).status).toBe(403);
    expect(finished).toEqual([]);
    // Downloaded: it asks for the typed word first, a wrong one is refused.
    let ask = "";
    await vi.waitFor(async () => {
      const r = await post("/bao-tri/tat-han", {});
      expect(r.status).toBe(200);
      ask = r.body;
    });
    expect(ask).toContain("Đã chép tệp chuyển máy sang USB chưa?");
    expect((await post("/bao-tri/tat-han", { typed: "xong" })).body).toContain("Chưa gõ đúng chữ xác nhận DA CHEP");
    expect(finished).toEqual([]);
    expect((await post("/bao-tri/tat-han", { typed: "DA CHEP" })).status).toBe(200);
    expect(finished).toEqual(["stop"]);
  });

  it("accepts an encrypted move file uploaded from the browser and lists it for restore", async () => {
    const calls: string[] = [];
    deps.restore = (f, pass) => (calls.push(`${f}:${pass}`), Promise.resolve());
    expect((await get("/bao-tri")).body).toContain("Tải tệp chuyển máy lên");
    expect((await rawPost("/bao-tri/tai-len", moveFile, {})).status).toBe(403);
    const ok = await rawPost("/bao-tri/tai-len", moveFile, { "x-csrf": csrf });
    expect(ok.status).toBe(200);
    const listed = readdirSync(join(tb.dir, "backups"));
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatch(/^linglot-move-tai-len-\d{8}T\d{6}-[0-9a-f]{6}\.lglbk$/);
    expect(readFileSync(join(tb.dir, "backups", listed[0] ?? "")).equals(moveFile)).toBe(true);
    const page = await get("/bao-tri");
    expect(page.body).toContain("Đã tải tệp chuyển máy lên");
    expect(page.body).toContain(`<option value="${listed[0]}" selected>`);
    await post("/bao-tri/khoi-phuc", { file: listed[0] ?? "", passphrase: "matkhau-dai-123", typed: "KHOI PHUC" });
    expect(calls).toEqual([`${listed[0]}:matkhau-dai-123`]);
  });

  it("keeps only the newest two uploads, each under its own name, and refuses when the disk is too full", async () => {
    const seen: string[] = [];
    for (let i = 0; i < 3; i++) {
      expect((await rawPost("/bao-tri/tai-len", moveFile, { "x-csrf": csrf })).status).toBe(200);
      seen.push(...readdirSync(join(tb.dir, "backups")).filter((n) => !seen.includes(n)));
      await tb.clock.advance(60_000);
    }
    expect(new Set(seen).size).toBe(3);
    expect(readdirSync(join(tb.dir, "backups")).sort()).toEqual(seen.slice(1).sort()); // the first one is gone
    await srv.close();
    srv = await startAdmin({ port: 0, host: "127.0.0.1", tokenFile: join(tb.dir, "config", "admin-token"), deps, clock: tb.clock, log: { info() {}, warn() {}, error() {} }, freeBytes: () => Promise.resolve(1024 ** 3) });
    const full = await rawPost("/bao-tri/tai-len", moveFile, { "x-csrf": csrf });
    expect(full.status).toBe(507);
    expect(full.body).toContain("Ổ đĩa không đủ chỗ");
    expect(readdirSync(join(tb.dir, "backups"))).toHaveLength(2);
  });

  it("prunes uploads by when they arrived, not by name", async () => {
    mkdirSync(join(tb.dir, "backups"), { recursive: true });
    const older = join(tb.dir, "backups", "linglot-move-tai-len-29991231T000000-ffffff.lglbk");
    const newer = join(tb.dir, "backups", "linglot-move-tai-len-20000101T000000-000000.lglbk");
    writeFileSync(older, moveFile);
    writeFileSync(newer, moveFile);
    utimesSync(older, new Date("2026-01-01T00:00:00Z"), new Date("2026-01-01T00:00:00Z"));
    utimesSync(newer, new Date("2026-06-01T00:00:00Z"), new Date("2026-06-01T00:00:00Z"));
    expect((await rawPost("/bao-tri/tai-len", moveFile, { "x-csrf": csrf })).status).toBe(200);
    const left = readdirSync(join(tb.dir, "backups"));
    expect(left).toHaveLength(2);
    expect(left).toContain("linglot-move-tai-len-20000101T000000-000000.lglbk");
    expect(left).not.toContain("linglot-move-tai-len-29991231T000000-ffffff.lglbk");
  });

  it("refuses a file that is not an encrypted Linglot backup, and one over the size limit, leaving nothing behind", async () => {
    expect((await rawPost("/bao-tri/tai-len", Buffer.from("PK\u0003\u0004 not ours"), { "x-csrf": csrf })).status).toBe(400);
    await srv.close();
    srv = await startAdmin({ port: 0, host: "127.0.0.1", tokenFile: join(tb.dir, "config", "admin-token"), deps, clock: tb.clock, log: { info() {}, warn() {}, error() {} }, maxUploadBytes: 1000 });
    expect((await rawPost("/bao-tri/tai-len", moveFile, { "x-csrf": csrf })).status).toBe(413);
    const left = existsSync(join(tb.dir, "backups")) ? readdirSync(join(tb.dir, "backups")) : [];
    expect(left).toEqual([]);
  });
});

describe("after a restart and other edge cases", () => {
  it("keeps old cookies and open pages valid across a restart, and re-issues the CSRF cookie on every page", async () => {
    await login();
    const page = await get("/bao-tri");
    const field = /name="_csrf" value="([0-9a-f]+)"/.exec(page.body)?.[1];
    expect(field).toBe(csrf);
    expect(page.headers["set-cookie"]).toEqual([`lgl_csrf=${csrf}; SameSite=Strict; Path=/`]);
    await srv.close();
    await start();
    // old cookies and the old page's field are still good
    expect((await post("/bao-tri/sao-luu", {})).status).toBe(303);
    // a browser that lost the CSRF cookie gets it back with one page load, then can post
    cookie = cookie.split("; ")[0] ?? "";
    expect((await send(srv, { method: "POST", path: "/bao-tri/sao-luu", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: `_csrf=${csrf}` })).status).toBe(403);
    const fresh = await get("/");
    cookie += "; " + ((fresh.headers["set-cookie"] as string[])[0] ?? "").split(";")[0];
    expect((await post("/bao-tri/sao-luu", {})).status).toBe(303);
  });

  it("never redirects to another host after login, whatever the path looks like", async () => {
    const r = await send(srv, { path: `//evil.example/x?t=${token}&a=1` });
    expect(r.status).toBe(303);
    expect(r.headers.location).toBe("/evil.example/x?a=1");
    expect((await send(srv, { path: "http://evil.example/", headers: {} })).status).toBe(400);
  });

  it("lists the unclear groups on the status page, with what the bot guessed", async () => {
    const dir = tb.bot.services.directory;
    dir.upsertGroup({ zaloId: "gx", name: "Lớp <b>A1</b> thử", memberCount: 4 });
    dir.classifyGroup("gx", { kind: "main", classId: "A1", confidence: 0.6, evidence: { source: "rule", detail: "tên nhóm", at: tb.clock.now() } });
    await login();
    const r = await get("/");
    expect(r.body).toContain("Nhóm chưa rõ (");
    dir.upsertGroup({ zaloId: "gy", name: "B1.9 NHÓM CHÍNH", memberCount: 4 });
    dir.classifyGroup("gy", { kind: "main", classId: "B1.9", confidence: 1, evidence: { source: "name", detail: "tên nhóm", at: tb.clock.now() } });
    expect((await get("/")).body).not.toContain("B1.9 NHÓM CHÍNH");
    expect(r.body).toContain("Lớp &lt;b&gt;A1&lt;/b&gt; thử");
    expect(r.body).toContain("nhóm lớp chính, lớp A1");
  });

  it("shows red when the AI account is refused, and green again after an answer", async () => {
    await login();
    await deps.secrets.set("AI_GEMINI_KEY", "test-key");
    const call = (ok: number, error: string | null) => tb.bot.services.db.prepare("INSERT INTO ai_calls (at, feature, tier, provider, model, prompt_id, prompt_version, input_tokens, output_tokens, cost_usd, ok, error) VALUES ('2026-12-21T09:00:00Z', 'x', 'writer', 'p', 'm', 'q', 1, 0, 0, 0, ?, ?)").run(ok, error);
    call(0, "gemini: HTTP 503");
    expect((await get("/")).body).toContain("AI: đã có khoá");
    call(0, "gemini: HTTP 402");
    expect((await get("/")).body).toContain("AI: đang bị từ chối hoặc lỗi");
    call(1, null);
    expect((await get("/")).body).toContain("AI: đã có khoá");
  });

  it("shows whether the Google key works and the address to share a file with, never the key", async () => {
    await login();
    expect((await get("/")).body).toContain("Google: chưa có khoá");
    deps.fileAccess = () => Promise.resolve({ state: "ok", email: "vinh@vi-du.iam.gserviceaccount.com" });
    expect((await get("/")).body).toContain("Chia sẻ file lớp cho vinh@vi-du.iam.gserviceaccount.com, quyền Người chỉnh sửa.");
    deps.fileAccess = () => Promise.resolve({ state: "failing", email: "vinh@vi-du.iam.gserviceaccount.com", detail: "invalid_grant" });
    expect((await get("/")).body).toContain("Google: khoá chưa dùng được");
    deps.fileAccess = () => Promise.reject(new Error("x"));
    expect((await get("/")).status).toBe(200);
  });

  it("starts everything with one button and one confirmation, for the classes named, and pauses it again", async () => {
    const { modes, settings, directory } = tb.bot.services;
    directory.upsertGroup({ zaloId: "gm", name: "B1.9 NHÓM CHÍNH", memberCount: 4 });
    directory.classifyGroup("gm", { kind: "main", classId: "B1.9", confidence: 1, evidence: { source: "name", detail: "tên nhóm", at: tb.clock.now() } });
    await login();
    expect((await get("/tinh-nang")).body).toContain("Vinh mới chỉ soạn nháp");
    const ask = await post("/tinh-nang/bat-dau", { classes: "b1.9" });
    expect(ask.body).toContain("Chỉ cho lớp B1.9.");
    expect(ask.body).toContain("1 nhóm chính, 0 nhóm giáo viên và 0 nhóm riêng");
    expect(modes.get("echo")).toBe("shadow");
    expect((await post("/tinh-nang/bat-dau", { classes: "B1.9", confirm: "yes" })).status).toBe(303);
    expect(modes.get("echo")).toBe("auto");
    expect(settings.effective<{ classes: string[] }>("outbox").classes).toEqual(["B1.9"]);
    await post("/tinh-nang/tam-nghi", {});
    expect(modes.get("echo")).toBe("shadow");
    expect(settings.effective<{ classes: string[] }>("outbox").classes).toEqual([]);
    // Anything that is no class code starts nothing.
    await post("/tinh-nang/bat-dau", { classes: "tất cả", confirm: "yes" });
    expect(modes.get("echo")).toBe("shadow");
  });

  it("a rollback names where it goes, goes there once, and the error banner goes once it is done", async () => {
    await login();
    const link = new FakeLauncherLink(true);
    deps.bot = { status: () => tb.bot.status(), services: { ...tb.bot.services, launcher: link } };
    const now = tb.clock.now();
    tb.bot.services.alerts.raise({ level: "warn", key: "update-watch:5", titleVi: "Có lỗi sau lần cập nhật gần đây", detailVi: "Công việc lỗi.", titleEn: "Errors after the recent update", detailEn: "A job failed." });
    // Nothing older on this computer: the button says why it cannot be used.
    link.emitStatus({ state: "done", messageVi: "Đã cập nhật lên bản 9.9.9-test.", at: new Date(now.getTime() - 60_000).toISOString(), rollbackTo: "" });
    const none = await get("/bao-tri");
    expect(none.body).toContain("Sau lần cập nhật gần đây có lỗi");
    expect(none.body).toMatch(/<button type="submit" class="secondary" disabled>Quay lại bản trước<\/button>/);
    expect(none.body).toContain("Không có bản cũ hơn trên máy để quay lại");
    link.emitStatus({ state: "done", messageVi: "Đã cập nhật lên bản 9.9.9-test.", at: new Date(now.getTime() - 60_000).toISOString(), rollbackTo: "9.9.8-test" });
    const ask = await post("/bao-tri/quay-lai", {});
    expect(ask.body).toContain("từ bản 9.9.9-test về bản 9.9.8-test");
    expect(ask.body).toContain('name="from" value="9.9.9-test"');
    expect(ask.body).toContain('name="to" value="9.9.8-test"');
    await post("/bao-tri/quay-lai", { confirm: "yes", from: "9.9.9-test", to: "9.9.8-test" });
    const rollbacks = (): unknown[] => link.sent.filter((m) => m.type === "rollback-request");
    expect(rollbacks()).toEqual([{ type: "rollback-request", from: "9.9.9-test", to: "9.9.8-test" }]);
    // The page went back (a new status after the alert): no red banner; a stale second press sends nothing.
    link.emitStatus({ state: "rolled_back", messageVi: "Đã quay lại bản 9.9.8-test.", at: new Date(now.getTime() + 60_000).toISOString(), from: "9.9.9-test", to: "9.9.8-test", rollbackTo: "9.9.7-test" });
    expect((await get("/bao-tri")).body).not.toContain("Sau lần cập nhật gần đây có lỗi");
    await post("/bao-tri/quay-lai", { confirm: "yes", from: "9.9.10-test", to: "9.9.9-test" });
    expect(rollbacks()).toHaveLength(1);
    expect((await get("/bao-tri")).body).toContain("không quay lại thêm");
    // While an update or rollback runs, a press is not "requested".
    link.emitStatus({ state: "switching", messageVi: "Đang quay lại", at: now.toISOString(), rollbackTo: "9.9.7-test" });
    await post("/bao-tri/quay-lai", { confirm: "yes", from: "9.9.9-test", to: "9.9.7-test" });
    expect(rollbacks()).toHaveLength(1);
    expect((await get("/bao-tri")).body).toContain("Đang có một lần cập nhật hoặc quay lại");
  });

  it("never repeats an old “newest version” as a fact: it says when the last check was and that pressing checks again", async () => {
    await login();
    const link = new FakeLauncherLink(true);
    deps.bot = { status: () => tb.bot.status(), services: { ...tb.bot.services, launcher: link } };
    const checked = new Date(tb.clock.now().getTime() - 40 * 60_000);
    link.emitStatus({ state: "idle", messageVi: "Đang dùng bản mới nhất (9.9.9-test).", messageEn: "Already on the newest version (9.9.9-test).", at: checked.toISOString(), from: "9.9.9-test" });
    for (const body of [(await post("/bao-tri/cap-nhat", {})).body, (await get("/bao-tri")).body]) {
      expect(body).not.toContain("Đang dùng bản mới nhất");
      expect(body).toMatch(/Lần kiểm tra bản mới gần nhất: \d\d:\d\d \d\d\/\d\d\/\d{4} \(40 phút trước\)\. Lúc đó chưa có bản nào mới hơn bản 9\.9\.9-test\./u);
    }
    expect((await post("/bao-tri/cap-nhat", {})).body).toContain("máy kiểm tra lại ngay và chỉ cài khi có bản mới hơn");
    // Any other state is the updater's own words, with when it said them.
    link.emitStatus({ state: "idle", messageVi: "Có bản mới 9.9.10-test.", at: checked.toISOString(), from: "9.9.9-test", to: "9.9.10-test" });
    expect((await post("/bao-tri/cap-nhat", {})).body).toMatch(/Trình cập nhật báo lúc [^:]+:\d\d \d\d\/\d\d\/\d{4} \(40 phút trước\): <strong>Có bản mới 9\.9\.10-test\. \(9\.9\.9-test → 9\.9\.10-test\)<\/strong>/u);
  });

  it("asks to confirm an update and shows the notes the launcher sent", async () => {
    await login();
    const ask = await post("/bao-tri/cap-nhat", {});
    expect(ask.status).toBe(200);
    expect(ask.body).toContain("Cập nhật bây giờ?");
    expect((await post("/bao-tri/cap-nhat", { confirm: "yes" })).status).toBe(303);
  });
});
