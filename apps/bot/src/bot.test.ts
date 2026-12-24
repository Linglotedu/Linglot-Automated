import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  backupName, createBackup, encryptFile, isEncryptedBackup, restoreBackup, defineAction, defineFeature, definePack, writeHeartbeat, loadMachineConfig, migrateDatabase, openDatabase, readHeartbeat, vnDate,
  type Channel, type FeatureDef, type PackDef,
} from "@linglot/core";
import { createHost } from "@linglot/host";
import { acquireBotLock, BotLockedError, BotRefusedError, BotStartError, compose, DB_BROKEN_VI, FakeLauncherLink, startFailureVi, type Bot } from "@linglot/runtime";
import { FakeAi, FakeChannel, FakeClock } from "@linglot/testkit";
import { calls, hears } from "@linglot/testkit/test-bot";

/** The model as these tests need it: "trạng thái" and "việc chậm" are the two fixture actions. */
const thinking = (): FakeAi => new FakeAi().reply(hears(/trang thai/), calls("fixture-status/status")).reply(hears(/viec cham/), calls("fixture-status/slow"));
import { FakeAdminClient, type AdminClient } from "./cli/admin-client.js";
import { devCoreFolder, type CliEnv } from "./cli/env.js";
import { CHECK_REFUSAL_VI } from "./cli/check.js";
import { DRY_RUN_REFUSED_VI } from "./cli/start.js";
import { createQrHolder, initialPassword, startAdminForBot } from "./cli/admin.js";
import { runCli } from "./cli/run.js";
import { PasswordStore } from "@linglot/admin";

const CONTROL = "g-dieu-hanh";
const BQL = "bql-lan";
const assetsRoot = devCoreFolder();

/** A tiny pack: one feature with a "trạng thái" action, its intent and one setting. */
const statusFeature: FeatureDef = defineFeature({
  id: "fixture-status",
  version: "1.0.0",
  title: { vi: "Trạng thái thử", en: "Fixture status" },
  description: { vi: "Trả lời “Trạng thái” trong nhóm điều hành để thử.", en: "Answers “Status” in the control group, for testing." },
  source: [],
  defaultMode: "shadow",
  settings: { schema: z.object({ replyAt: z.string().regex(/^\d\d:\d\d$/) }), defaults: { replyAt: "08:00" } },
  actions: [
    defineAction({
      id: "fixture-status/status", feature: "fixture-status", args: z.object({}), permission: ["role:bql"], readOnly: true, noConfirm: true,
      idempotencyKey: () => "status-once",
      run: () => Promise.resolve({ messageVi: "Bot vẫn chạy tốt." }),
    }),
    defineAction({
      id: "fixture-status/slow", feature: "fixture-status", args: z.object({}), permission: ["role:bql"], readOnly: true, noConfirm: true,
      idempotencyKey: () => "slow-once",
      run: async () => {
        slowStarted = true;
        await slowGate;
        return { messageVi: "Xong việc chậm." };
      },
    }),
  ],
  intents: [
    { action: "fixture-status/status", feature: "fixture-status", label: { vi: "Trạng thái", en: "Status" } },
    { action: "fixture-status/slow", feature: "fixture-status", label: { vi: "Việc chậm", en: "Slow job" } },
  ],
});
let slowStarted = false;
let slowGate: Promise<void> = Promise.resolve();
const fixturePack: PackDef<unknown> = definePack({ id: "fixture", migrations: [], services: () => ({}), features: [statusFeature] });

let dir: string;
let clock: FakeClock;
let channel: FakeChannel;
let bots: Bot[];
const fakeFetch = (() => Promise.resolve(new Response(null, { headers: { date: clock.now().toUTCString() } }))) as unknown as typeof fetch;

function writeMachine(yaml: string): void {
  mkdirSync(join(dir, "config"), { recursive: true });
  writeFileSync(join(dir, "config", "machine.yaml"), yaml);
}

async function makeBot(over: Partial<Parameters<typeof compose>[0]> = {}): Promise<Bot> {
  const bot = await compose({
    dataDir: dir, root: dir, host: over.host ?? createHost(loadMachineConfig(dir), dir, { warn: () => {} }), channel, ai: thinking(), clock, dryRun: false,
    pack: fixturePack, assetsRoot, fetchImpl: fakeFetch, launcher: new FakeLauncherLink(false), random: () => 0.5, burstWaitMs: 0, ...over,
  });
  bots.push(bot);
  return bot;
}

/** An encrypted backup of the bot's data at `out`, with the password "dung-mat-khau-1". */
async function prepareMoveFile(bot: Bot, out: string): Promise<void> {
  const plain = `${out}.plain.tar.gz`;
  await createBackup({ dataDir: dir, outFile: plain, includeMedia: false, db: bot.services.db, clock });
  await encryptFile(plain, out, "dung-mat-khau-1");
  rmSync(plain);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dữ liệu thử nghiệm-"));
  clock = new FakeClock(vnDate(2026, 12, 18, 10, 0));
  channel = new FakeChannel({ clock });
  bots = [];
  writeMachine(`host: dev\ncontrolGroupId: ${CONTROL}\n`);
});
afterEach(async () => {
  for (const b of bots) await b.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe("compose", () => {
  it("a stuck Zalo login: one critical alert and a request to restart the process (exit 1, the launcher restarts it)", async () => {
    const exits: number[] = [];
    const bot = await makeBot({ requestExit: (code) => void exits.push(code) });
    await bot.start();
    channel.loginStuck();
    channel.loginStuck();
    expect(exits).toEqual([1]);
    const rows = bot.services.db.prepare("SELECT key, level FROM alerts WHERE key = 'channel.login-stuck'").all();
    expect(rows).toEqual([{ key: "channel.login-stuck", level: "critical" }]);
    await bot.stop();
  });

  it("alerts once per outage after 20 minutes down and once when back: down → back → down gives three lines", async () => {
    const bot = await makeBot();
    await bot.start();
    const rows = (): { key: string; level: string; title_vi: string; detail_vi: string }[] =>
      (bot.services.db.prepare("SELECT key, level, title_vi, detail_vi FROM alerts ORDER BY id").all() as { key: string; level: string; title_vi: string; detail_vi: string }[]).filter((r) => r.key.startsWith("channel."));
    channel.goOffline();
    await clock.advance(19 * 60_000);
    channel.retrying(); // slow background tries come and go: still the same outage
    channel.goOffline();
    expect(rows()).toEqual([]);
    await clock.advance(60_000);
    expect(rows().map((r) => [r.level, r.title_vi])).toEqual([["critical", "Zalo mất kết nối hơn 20 phút"]]);
    expect(rows()[0]?.detail_vi).toContain("Bot vẫn tự thử lại.");
    channel.reconnect();
    await clock.advance(5 * 60_000);
    channel.disconnect(1006);
    channel.giveUpReconnecting();
    await clock.advance(20 * 60_000);
    expect(rows().map((r) => [r.level, r.title_vi])).toEqual([
      ["critical", "Zalo mất kết nối hơn 20 phút"],
      ["warn", "Zalo đã kết nối lại"],
      ["critical", "Zalo mất kết nối hơn 20 phút"],
    ]);
    // A short drop never alerts.
    channel.reconnect();
    channel.disconnect();
    await clock.advance(10 * 60_000);
    channel.reconnect();
    await clock.advance(30 * 60_000);
    expect(rows()).toHaveLength(4); // only the back line of the second outage was added
    await bot.stop();
  });

  it("tells the launcher, in health.json, when to update by itself and whether a broadcast is going out", async () => {
    const bot = await makeBot();
    await bot.start();
    expect(readHeartbeat(join(dir, "health.json"))).toMatchObject({ updates: { auto: true, at: "03:00" }, broadcasting: false });
    bot.services.settings.setOverride("updates", "auto", false, "admin-page", "test");
    bot.services.settings.setOverride("updates", "autoAt", "04:15", "admin-page", "test");
    // A broadcast still going out (the dispatcher would finish a real one to unknown groups at once).
    bot.services.db.prepare("INSERT INTO broadcasts (id, feature, requested_by, message_json, state, created_at) VALUES ('b1', 'fixture-status', 'tester', '{}', 'running', ?)").run(clock.now().toISOString());
    expect(bot.status().broadcasting).toBe(true);
    bot.services.db.prepare("UPDATE broadcasts SET state = 'done' WHERE id = 'b1'").run();
    expect(bot.status().broadcasting).toBe(false);
    await clock.advance(30_000);
    expect(readHeartbeat(join(dir, "health.json"))).toMatchObject({ updates: { auto: false, at: "04:15" } });
    await bot.stop();
    expect(bot.status().updates).toBeUndefined();
  });

  it("starts, answers a control-room request end to end, writes heartbeats and stops cleanly", async () => {
    const bot = await makeBot();
    expect(readHeartbeat(join(dir, "health.json"))).toMatchObject({ phase: "starting", pid: process.pid });
    const s = bot.services;
    s.directory.upsertGroup({ zaloId: CONTROL, name: "Điều hành Linglot", memberCount: 4 });
    s.directory.grantRole(BQL, "bql");
    s.modes.set("fixture-status", "auto", { kind: "admin-page" }, "test");
    await bot.start();
    expect(bot.status()).toMatchObject({ phase: "running", features: { loaded: ["core-maintenance", "fixture-status"], failed: [] } });
    expect(readHeartbeat(join(dir, "health.json"))?.phase).toBe("running");

    channel.deliver({ threadId: CONTROL, senderId: BQL, msgId: "m1", text: "Trạng thái" });
    await clock.advance(30_000);
    expect(channel.sent.map((m) => [m.threadId, m.text])).toEqual([[CONTROL, "Bot vẫn chạy tốt."]]);
    const hb = readHeartbeat(join(dir, "health.json"));
    expect(hb).toMatchObject({ phase: "running", queue: { queued: 0, drafts: 0 }, channel: { connected: true } });
    expect(new Date(hb!.at).getTime()).toBe(clock.now().getTime());

    await bot.stop();
    expect(bot.status().phase).toBe("stopped");
    expect(readHeartbeat(join(dir, "health.json"))?.phase).toBe("stopping");
    expect(existsSync(join(dir, "bot.lock"))).toBe(false);
  });

  it("starts with only a warning when the first heartbeat cannot be written (health.json blocked)", async () => {
    mkdirSync(join(dir, "health.json", "chặn"), { recursive: true }); // neither the rename nor a direct write can succeed
    const bot = await makeBot();
    await bot.start();
    expect(bot.status().phase).toBe("running");
  });

  it("refuses a second bot on the same data folder", async () => {
    await makeBot();
    const err = await makeBot().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BotRefusedError);
    expect((err as BotRefusedError).reason).toBe("locked");
  });

  it("refuses to start on a data folder that was moved to another machine", async () => {
    writeFileSync(join(dir, "MOVED.txt"), "đã chuyển");
    const err = await makeBot().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BotRefusedError);
    expect((err as BotRefusedError).reason).toBe("moved");
    expect(existsSync(join(dir, "bot.lock"))).toBe(false);
  });

  it("in a dry run sends nothing to the channel but records the reply as sent", async () => {
    const bot = await makeBot({ dryRun: true });
    bot.services.directory.upsertGroup({ zaloId: CONTROL, name: "Điều hành", memberCount: 4 });
    bot.services.directory.grantRole(BQL, "bql");
    bot.services.modes.set("fixture-status", "auto", { kind: "admin-page" }, "test");
    await bot.start();
    channel.deliver({ threadId: CONTROL, senderId: BQL, msgId: "m1", text: "trạng thái" });
    await clock.advance(30_000);
    expect(channel.sent).toEqual([]);
    expect(bot.services.db.prepare("SELECT state FROM outbox").all()).toEqual([{ state: "sent" }]);
  });

  it("waits for a message still being handled before closing the database on stop", async () => {
    let open: () => void = () => {};
    slowStarted = false;
    slowGate = new Promise<void>((r) => (open = r));
    const bot = await makeBot();
    bot.services.directory.upsertGroup({ zaloId: CONTROL, name: "Điều hành", memberCount: 4 });
    bot.services.directory.grantRole(BQL, "bql");
    bot.services.modes.set("fixture-status", "auto", { kind: "admin-page" }, "test");
    await bot.start();
    channel.deliver({ threadId: CONTROL, senderId: BQL, msgId: "m-slow", text: "việc chậm" });
    for (let i = 0; i < 50 && !slowStarted; i++) await new Promise((r) => setTimeout(r, 5));
    expect(slowStarted).toBe(true);
    const stopped = bot.stop();
    await new Promise((r) => setTimeout(r, 20));
    expect(bot.status().phase).toBe("stopping");
    open();
    await stopped;
    const db = openDatabase(join(dir, "db", "linglot.sqlite"));
    try {
      expect(db.prepare("SELECT idempotency_key, state FROM outbox").all()).toEqual([{ idempotency_key: "reply:m-slow", state: "queued" }]);
    } finally {
      db.close();
    }
    expect(existsSync(join(dir, "bot.lock"))).toBe(false);
  });

  it("goes to needs-attention, not running, when the channel cannot start", async () => {
    const broken: Channel = Object.assign(Object.create(channel) as FakeChannel, { start: () => Promise.reject(new Error("mất mạng")) });
    const bot = await makeBot({ channel: broken });
    await bot.start();
    for (let i = 0; i < 50 && bot.status().phase === "running"; i++) await new Promise((r) => setTimeout(r, 5));
    expect(bot.status()).toMatchObject({ phase: "needs-attention", reasonVi: "Kênh Zalo không khởi động được: mất mạng" });
    expect(readHeartbeat(join(dir, "health.json"))?.phase).toBe("needs-attention");
  });

  it("does not start (or migrate) on a damaged database and says so in health.json", async () => {
    mkdirSync(join(dir, "db"), { recursive: true });
    writeFileSync(join(dir, "db", "linglot.sqlite"), "đây không phải cơ sở dữ liệu ".repeat(400));
    const err = await makeBot().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BotStartError);
    expect(readHeartbeat(join(dir, "health.json"))).toMatchObject({ phase: "failed", reasonVi: DB_BROKEN_VI });
    expect(readdirSync(join(dir, "alerts", "pending")).length).toBe(1);
    expect(existsSync(join(dir, "bot.lock"))).toBe(false);
  });

  it("writes a failed health.json naming machine.yaml when it cannot be read", async () => {
    const host = createHost(loadMachineConfig(dir), dir, { warn: () => {} });
    writeMachine("host: [không hợp lệ\n");
    const err = await makeBot({ host }).catch((e: unknown) => e);
    expect(startFailureVi(err)).toMatch(/^Không đọc được tệp cấu hình máy \(machine\.yaml\): /);
    expect(readHeartbeat(join(dir, "health.json"))).toMatchObject({ phase: "failed" });
  });

  it("an installed computer with machine.yaml empty, missing or not windows-service refuses to start, never as dev", async () => {
    mkdirSync(join(dir, "bin", "service"), { recursive: true });
    writeFileSync(join(dir, "bin", "service", "LinglotAssistant.exe"), "winsw");
    for (const yaml of ["", "  \n", undefined, "host: dev\n"]) {
      if (yaml === undefined) rmSync(join(dir, "config", "machine.yaml"));
      else writeMachine(yaml);
      const err = await makeBot().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(BotStartError);
      expect(startFailureVi(err)).toContain("machine.yaml");
      expect(startFailureVi(err)).toContain("Cai dat Linglot.cmd");
      expect(readHeartbeat(join(dir, "health.json"))).toMatchObject({ phase: "failed" });
    }
    // The same file on a development checkout (no installed service) is the developer's default.
    rmSync(join(dir, "bin"), { recursive: true });
    writeMachine("");
    await expect(makeBot()).resolves.toBeDefined();
  });

  it("refuses to start with a new empty database when the one it had is gone; a first start makes one", async () => {
    const first = await makeBot();
    await first.stop();
    bots = [];
    expect(existsSync(join(dir, "db-created"))).toBe(true);
    rmSync(join(dir, "db"), { recursive: true, force: true });
    const err = await makeBot().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BotStartError);
    expect(startFailureVi(err)).toContain("khôi phục");
    expect(existsSync(join(dir, "db", "linglot.sqlite"))).toBe(false); // no new empty database
    expect(readHeartbeat(join(dir, "health.json"))).toMatchObject({ phase: "failed" });
    expect(readdirSync(join(dir, "alerts", "pending")).length).toBe(1);
  });

  it("wires the launcher link: overrides with their defaults, pending alert files read on a nudge", async () => {
    const link = new FakeLauncherLink();
    const bot = await makeBot({ launcher: link });
    await bot.start();
    bot.services.settings.setOverride("alerts", "maxPerMinute", 7, "tri", "test");
    expect(link.overridesProvider()).toEqual([{ scope: "alerts", path: "maxPerMinute", classId: "", default: bot.services.settings.overrideDefaults()[0]!.default }]);
    expect(link.overridesProvider()[0]!.default).not.toBeUndefined();
    mkdirSync(join(dir, "alerts", "pending"), { recursive: true });
    writeFileSync(join(dir, "alerts", "pending", "x.json"), JSON.stringify({ level: "warn", key: "update-watch:57", titleVi: "Lỗi sau khi cập nhật", detailVi: "Công việc lỗi", at: clock.now().toISOString() }));
    link.emitAlertsPending();
    await vi.waitFor(() => {
      const rows = bot.services.db.prepare("SELECT key FROM alerts WHERE key = 'update-watch:57'").all();
      expect(rows).toHaveLength(1);
    });
  });

  it("holds family sends at start when the clock is off", async () => {
    const off = (() => Promise.resolve(new Response(null, { headers: { date: new Date(clock.now().getTime() - 10 * 60_000).toUTCString() } }))) as unknown as typeof fetch;
    const bot = await makeBot({ fetchImpl: off });
    await bot.start();
    await bot.services.checkClock();
    expect(bot.status().familyHold).toBe("đồng hồ máy nhanh 10 phút");
  });

  it("after a restore sends nothing that was queued or due in the backup, and tells the owner", async () => {
    const bot = await makeBot();
    const s = bot.services;
    s.directory.upsertGroup({ zaloId: CONTROL, name: "Điều hành Linglot", memberCount: 4 });
    s.modes.set("fixture-status", "auto", { kind: "admin-page" }, "test");
    s.outbox.enqueue({ threadId: CONTROL, threadKind: "group", text: "Tin đã gửi sau bản sao lưu" }, { priority: 2, idempotencyKey: "old-1", feature: "fixture-status", correlationId: "c1" });
    const past = new Date(clock.now().getTime() - 60 * 60_000).toISOString();
    s.db.prepare("INSERT INTO jobs (key, feature, job_id, next_run_at) VALUES ('core-maintenance:integrity', 'core-maintenance', 'integrity', ?)").run(past);
    s.db.prepare("INSERT INTO timers (key, at, handler_id, payload_json) VALUES ('t1', ?, 'nobody', '{}')").run(past);
    const file = join(dir, "backups", "b.tar.gz");
    await createBackup({ dataDir: dir, outFile: file, includeMedia: false, db: s.db, clock });
    await bot.stop();
    await restoreBackup({ clock, file, dataDir: dir, force: true });

    const again = await makeBot();
    await again.start();
    await clock.advance(60_000);
    expect(channel.sent).toEqual([]);
    const db = again.services.db;
    expect(db.prepare("SELECT state, reason FROM outbox").all()).toEqual([{ state: "skipped", reason: "restored from backup" }]);
    const job = db.prepare("SELECT last_run_at, next_run_at FROM jobs WHERE key = 'core-maintenance:integrity'").get() as { last_run_at: string | null; next_run_at: string };
    expect(job.last_run_at).toBeNull();
    expect(new Date(job.next_run_at).getTime()).toBeGreaterThan(clock.now().getTime());
    expect(db.prepare("SELECT COUNT(*) AS n FROM timers").get()).toEqual({ n: 0 });
    const alert = db.prepare("SELECT level, detail_vi, detail_en FROM alerts WHERE key LIKE 'restore.settled:%'").all() as { level: string; detail_vi: string; detail_en: string }[];
    expect(alert).toHaveLength(1);
    expect(alert[0]!.detail_vi).toContain("1 tin chưa gửi đã bị bỏ");
    expect(alert[0]!.detail_en).toContain("1 unsent messages were dropped");
    expect(existsSync(join(dir, "RESTORED.json"))).toBe(false);
  });
});

describe("admin page wiring", () => {
  async function adminFor(bot: Bot, requestRestart: () => void): Promise<{ port: number; close(): Promise<void> }> {
    const machine = loadMachineConfig(dir);
    return startAdminForBot({
      bot, channel, host: createHost(machine, dir, { warn: () => {} }), machine: bot.services.machine, dataDir: dir, clock, version: "0.1.0-test", fetchImpl: fakeFetch,
      pack: fixturePack, qr: createQrHolder(clock), loadOptions: () => ({ pack: fixturePack, assetsRoot, clock, log: { info() {}, warn() {}, error() {} }, ai: new FakeAi() }), port: 0, requestRestart,
    });
  }

  it("container mode: the page stays on this machine without a password, opens to the network with one, and offers no in-app update", async () => {
    const bot = await makeBot();
    await bot.start();
    const machine = bot.services.machine;
    machine.adminHost = "0.0.0.0";
    machine.host = "linux-docker";
    const raised: string[] = [];
    const realRaise = bot.services.alerts.raise.bind(bot.services.alerts);
    bot.services.alerts.raise = (a) => {
      raised.push(a.key);
      return realRaise(a);
    };
    const opts = { bot, channel, host: createHost({ ...machine, host: "dev" }, dir, { warn: () => {} }), machine, dataDir: dir, clock, version: "0.1.0-test", fetchImpl: fakeFetch, pack: fixturePack, qr: createQrHolder(clock), loadOptions: () => ({ pack: fixturePack, assetsRoot, clock, log: { info() {}, warn() {}, error() {} }, ai: new FakeAi() }), port: 0, requestRestart: () => {} };
    const refused = await startAdminForBot({ ...opts, env: {} });
    try {
      expect(raised).toContain("admin.no-password");
      const token = readFileSync(join(dir, "config", "admin-token"), "utf8").trim();
      const update = await fetch(`http://127.0.0.1:${refused.port}/api/update`, { method: "POST", headers: { authorization: `Bearer ${token}` } });
      expect(update.status).toBe(409);
      const login = await fetch(`http://127.0.0.1:${refused.port}/?t=${token}`, { redirect: "manual" });
      const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      const page = await (await fetch(`http://127.0.0.1:${refused.port}/bao-tri`, { headers: { cookie: `${cookie}; lgl_lang=en` } })).text();
      expect(page).toContain("The bot runs on a server and updates itself every night at 03:00");
      expect(page).not.toContain('action="/bao-tri/cap-nhat"');
    } finally {
      await refused.close();
    }
    // A password from the environment opens it (only while none is stored).
    expect(initialPassword(join(dir, "config"), { LINGLOT_ADMIN_PASSWORD: "short" }, clock.now())).toBe("too-short");
    const open = await startAdminForBot({ ...opts, env: { LINGLOT_ADMIN_PASSWORD: "correct horse" } });
    try {
      expect(new PasswordStore(join(dir, "config")).verify("correct horse")).toBe(true);
      expect(raised.filter((k) => k === "admin.no-password")).toHaveLength(1);
      expect(initialPassword(join(dir, "config"), { LINGLOT_ADMIN_PASSWORD: "another one" }, clock.now())).toBe("kept");
    } finally {
      await open.close();
    }
  });

  it("serves /api/status with the access token, and refuses without it", async () => {
    const bot = await makeBot();
    await bot.start();
    const admin = await adminFor(bot, () => {});
    try {
      const token = readFileSync(join(dir, "config", "admin-token"), "utf8").trim();
      const ok = await fetch(`http://127.0.0.1:${admin.port}/api/status`, { headers: { authorization: `Bearer ${token}` } });
      expect(ok.status).toBe(200);
      expect(((await ok.json()) as { phase: string; version: string }).phase).toBe("running");
      expect((await fetch(`http://127.0.0.1:${admin.port}/api/status`)).status).toBe(401);
    } finally {
      await admin.close();
    }
  });

  it("shows each feature's title and description on the Tính năng page", async () => {
    const bot = await makeBot();
    await bot.start();
    const admin = await adminFor(bot, () => {});
    try {
      const token = readFileSync(join(dir, "config", "admin-token"), "utf8").trim();
      const login = await fetch(`http://127.0.0.1:${admin.port}/?t=${token}`, { redirect: "manual" });
      const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      const page = await (await fetch(`http://127.0.0.1:${admin.port}/tinh-nang`, { headers: { cookie } })).text();
      expect(page).toContain("Trạng thái thử");
      // Song ngữ by default: the English under the Vietnamese.
      expect(page).toContain('<p>Trả lời “Trạng thái” trong nhóm điều hành để thử.<span class="en" lang="en">Answers “Status” in the control group, for testing.</span></p>');
    } finally {
      await admin.close();
    }
  });

  it("“Sao lưu ngay” also leaves the encrypted copy for elsewhere, named in Vietnam time, once a password is set", async () => {
    const bot = await makeBot();
    await bot.start();
    const copy = join(dir, "backups", "offsite");
    bot.services.machine.backupCopyDir = copy;
    const admin = await adminFor(bot, () => {});
    try {
      const token = readFileSync(join(dir, "config", "admin-token"), "utf8").trim();
      const base = `http://127.0.0.1:${admin.port}`;
      const login = await fetch(`${base}/?t=${token}`, { redirect: "manual" });
      const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      const csrf = /lgl_csrf=([0-9a-f]+)/.exec(cookie)![1]!;
      const press = () => fetch(`${base}/bao-tri/sao-luu`, { method: "POST", redirect: "manual", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: csrf }) });
      await press();
      expect(existsSync(copy)).toBe(false);
      await createHost(loadMachineConfig(dir), dir, { warn: () => {} }).secrets.set("BACKUP_PASSPHRASE", "mat-khau-thu");
      await press();
      expect(readdirSync(copy)).toEqual([`${backupName(clock.now())}.lglbk`]);
      expect(await isEncryptedBackup(join(copy, readdirSync(copy)[0]!))).toBe(true);
    } finally {
      await admin.close();
    }
  });

  it("backs up from the page and restores that file: the bot stops under the lock and the process is asked to restart", async () => {
    const bot = await makeBot();
    await bot.start();
    let restarted = 0;
    const admin = await adminFor(bot, () => restarted++);
    try {
      const token = readFileSync(join(dir, "config", "admin-token"), "utf8").trim();
      const base = `http://127.0.0.1:${admin.port}`;
      const login = await fetch(`${base}/?t=${token}`, { redirect: "manual" });
      const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      const csrf = /lgl_csrf=([0-9a-f]+)/.exec(cookie)![1]!;
      const form = (fields: Record<string, string>) => ({ method: "POST", redirect: "manual" as const, headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: csrf, ...fields }).toString() });
      expect((await fetch(`${base}/bao-tri/sao-luu`, form({}))).status).toBe(303);
      const file = readdirSync(join(dir, "backups")).find((n) => n.endsWith(".tar.gz"))!;
      expect(file).toBeTruthy();
      // The answer needs no database (the bot has closed it): the outcome and the next step, never the plain 500.
      const res = await fetch(`${base}/bao-tri/khoi-phuc`, form({ file, typed: "KHOI PHUC" }));
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(body).toContain("Đã khôi phục");
      expect(body).toContain("Mở lại Bảng điều khiển");
      expect(restarted).toBe(1);
      expect(bot.status().phase).toBe("stopped");
      expect(existsSync(join(dir, "bot.lock"))).toBe(false);
      expect(existsSync(join(dir, "db", "linglot.sqlite"))).toBe(true);
      // Until the process restarts, every page says so instead of failing on the closed database.
      const after = await fetch(`${base}/bao-tri`, { headers: { cookie } });
      expect(after.status).toBe(503);
      expect(await after.text()).toContain("Bot đang khởi động lại");
    } finally {
      await admin.close();
    }
  });

  it("restoring a backup made on another computer leaves its Zalo session behind and says to sign in with a QR", async () => {
    const bot = await makeBot();
    await bot.start();
    const admin = await adminFor(bot, () => {});
    try {
      mkdirSync(join(dir, "zalo"), { recursive: true });
      writeFileSync(join(dir, "zalo", "session.json"), '{"s":"old-pc"}');
      const token = readFileSync(join(dir, "config", "admin-token"), "utf8").trim();
      const base = `http://127.0.0.1:${admin.port}`;
      const login = await fetch(`${base}/?t=${token}`, { redirect: "manual" });
      const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      const csrf = /lgl_csrf=([0-9a-f]+)/.exec(cookie)![1]!;
      const form = (fields: Record<string, string>) => ({ method: "POST", redirect: "manual" as const, headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: csrf, ...fields }).toString() });
      await fetch(`${base}/bao-tri/sao-luu`, form({}));
      const file = readdirSync(join(dir, "backups")).find((n) => n.endsWith(".tar.gz"))!;
      // As if this were a second computer: another install (admin token), no session of its own yet.
      writeFileSync(join(dir, "config", "admin-token"), "f".repeat(64));
      rmSync(join(dir, "zalo"), { recursive: true });
      const body = await (await fetch(`${base}/bao-tri/khoi-phuc`, form({ file, typed: "KHOI PHUC" }))).text();
      expect(body).toContain("Phiên Zalo không được mang sang");
      expect(existsSync(join(dir, "zalo", "session.json"))).toBe(false);
    } finally {
      await admin.close();
    }
  });

  it("a wrong password on a restore says so on a page that needs no database", async () => {
    const bot = await makeBot();
    await bot.start();
    const admin = await adminFor(bot, () => {});
    try {
      mkdirSync(join(dir, "backups"), { recursive: true });
      await prepareMoveFile(bot, join(dir, "backups", "linglot-move-20261218T090000.lglbk"));
      const token = readFileSync(join(dir, "config", "admin-token"), "utf8").trim();
      const base = `http://127.0.0.1:${admin.port}`;
      const login = await fetch(`${base}/?t=${token}`, { redirect: "manual" });
      const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      const csrf = /lgl_csrf=([0-9a-f]+)/.exec(cookie)![1]!;
      const form = (fields: Record<string, string>) => ({ method: "POST", redirect: "manual" as const, headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: csrf, ...fields }).toString() });
      // No password at all: refused before anything stops, the page still works.
      expect((await fetch(`${base}/bao-tri/khoi-phuc`, form({ file: "linglot-move-20261218T090000.lglbk", typed: "KHOI PHUC" }))).status).toBe(303);
      expect(bot.status().phase).toBe("running");
      expect(await (await fetch(`${base}/bao-tri`, { headers: { cookie } })).text()).toContain("Chưa khôi phục");
      const res = await fetch(`${base}/bao-tri/khoi-phuc`, form({ file: "linglot-move-20261218T090000.lglbk", passphrase: "sai-mat-khau-1", typed: "KHOI PHUC" }));
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("Khôi phục không thành công");
    } finally {
      await admin.close();
    }
  });

  it("a double click on Restore runs one restore and asks for one restart", async () => {
    const bot = await makeBot();
    await bot.start();
    let restarted = 0;
    const admin = await adminFor(bot, () => restarted++);
    try {
      const token = readFileSync(join(dir, "config", "admin-token"), "utf8").trim();
      const base = `http://127.0.0.1:${admin.port}`;
      const login = await fetch(`${base}/?t=${token}`, { redirect: "manual" });
      const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      const csrf = /lgl_csrf=([0-9a-f]+)/.exec(cookie)![1]!;
      const form = (fields: Record<string, string>) => ({ method: "POST", redirect: "manual" as const, headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: csrf, ...fields }).toString() });
      await fetch(`${base}/bao-tri/sao-luu`, form({}));
      const file = readdirSync(join(dir, "backups")).find((n) => n.endsWith(".tar.gz"))!;
      const [a, b] = await Promise.all([fetch(`${base}/bao-tri/khoi-phuc`, form({ file, typed: "KHOI PHUC" })), fetch(`${base}/bao-tri/khoi-phuc`, form({ file, typed: "KHOI PHUC" }))]);
      const texts = [await a.text(), await b.text()];
      expect(restarted).toBe(1);
      expect(readdirSync(join(dir, "backups")).filter((n) => n.startsWith("linglot-truoc-khoi-phuc-"))).toHaveLength(1);
      expect(texts.filter((t) => t.includes("Đã khôi phục"))).toHaveLength(1);
      expect(texts.some((t) => t.includes("đừng bấm lại") || t.includes("Bot đang khởi động lại"))).toBe(true);
    } finally {
      await admin.close();
    }
  });

  it("keeps the data from just before a page restore in a file that restores it back", async () => {
    const bot = await makeBot();
    await bot.start();
    const admin = await adminFor(bot, () => {});
    try {
      const token = readFileSync(join(dir, "config", "admin-token"), "utf8").trim();
      const base = `http://127.0.0.1:${admin.port}`;
      const login = await fetch(`${base}/?t=${token}`, { redirect: "manual" });
      const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      const csrf = /lgl_csrf=([0-9a-f]+)/.exec(cookie)![1]!;
      const form = (fields: Record<string, string>) => ({ method: "POST", redirect: "manual" as const, headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: csrf, ...fields }).toString() });
      await fetch(`${base}/bao-tri/sao-luu`, form({}));
      const older = readdirSync(join(dir, "backups")).find((n) => n.endsWith(".tar.gz"))!;
      bot.services.directory.upsertGroup({ zaloId: "g-moi", name: "Nhóm sau bản sao lưu", memberCount: 3 });
      await clock.advance(60_000);
      await fetch(`${base}/bao-tri/khoi-phuc`, form({ file: older, typed: "KHOI PHUC" }));
      const kept = readdirSync(join(dir, "backups")).find((n) => n.startsWith("linglot-truoc-khoi-phuc-"))!;
      expect(kept).toMatch(/^linglot-truoc-khoi-phuc-\d{8}-\d{6}\.tar\.gz$/);
      const groups = (): string[] => {
        const db = openDatabase(join(dir, "db", "linglot.sqlite"));
        try {
          return (db.prepare("SELECT zalo_id FROM dir_groups").all() as { zalo_id: string }[]).map((r) => r.zalo_id);
        } finally {
          db.close();
        }
      };
      expect(groups()).not.toContain("g-moi");
      await restoreBackup({ clock, file: join(dir, "backups", kept), dataDir: dir, force: true });
      expect(groups()).toContain("g-moi");
    } finally {
      await admin.close();
    }
  });
});

describe("machine move from the page", () => {
  it("makes the encrypted file, stops the bot but keeps the page up to download it, then asks the process to end", async () => {
    const bot = await makeBot();
    await bot.start();
    let restarted = 0;
    const machine = loadMachineConfig(dir);
    const real = createHost(machine, dir, { warn: () => {} });
    const service: string[] = [];
    const host = { ...real, service: { ...real.service, disable: () => (service.push("disable"), Promise.resolve()), stop: () => (service.push("stop"), Promise.resolve()) } };
    const admin = await startAdminForBot({
      bot, channel, host, machine: bot.services.machine, dataDir: dir, clock, version: "0.1.0-test", fetchImpl: fakeFetch,
      pack: fixturePack, qr: createQrHolder(clock), loadOptions: () => ({ pack: fixturePack, assetsRoot, clock, log: { info() {}, warn() {}, error() {} }, ai: new FakeAi() }), port: 0,
      requestRestart: () => restarted++,
    });
    try {
      const token = readFileSync(join(dir, "config", "admin-token"), "utf8").trim();
      const base = `http://127.0.0.1:${admin.port}`;
      const login = await fetch(`${base}/?t=${token}`, { redirect: "manual" });
      const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      const csrf = /lgl_csrf=([0-9a-f]+)/.exec(cookie)![1]!;
      const form = (fields: Record<string, string>) => ({ method: "POST", redirect: "manual" as const, headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: csrf, ...fields }).toString() });
      expect((await fetch(`${base}/bao-tri/chuyen-may`, form({ passphrase: "matkhau-dai-123", passphrase2: "matkhau-dai-123", typed: "CHUYEN MAY" }))).status).toBe(303);
      expect(bot.status().phase).toBe("stopped");
      expect(existsSync(join(dir, "MOVED.txt"))).toBe(true);
      expect(restarted).toBe(0);
      // The service stays enabled until "Tắt hẳn": after a reboot the launcher serves this page again.
      expect(service).toEqual([]);
      const page = await (await fetch(`${base}/`, { headers: { cookie } })).text();
      expect(page).toContain("Đã tạo tệp chuyển máy. Bot đã dừng trên máy này.");
      expect(page).toContain("Tải tệp chuyển máy về");
      // Not before the file was downloaded.
      const early = await fetch(`${base}/bao-tri/tat-han`, form({ typed: "DA CHEP" }));
      expect(early.status).toBe(409);
      expect(await early.text()).toContain("Chưa tải tệp chuyển máy về");
      expect(service).toEqual([]);
      const file = await fetch(`${base}/bao-tri/tep-chuyen-may/tai-ve`, { headers: { cookie } });
      expect(file.status).toBe(200);
      expect(file.headers.get("content-disposition")).toMatch(/^attachment; filename="linglot-move-\d{8}T\d{6}\.lglbk"$/);
      expect(Buffer.from(await file.arrayBuffer()).subarray(0, 6).toString("latin1")).toBe("LGLBK1");
      // Then it asks for the typed word (once the server has seen the download end; a refusal changes nothing).
      let ask = "";
      await vi.waitFor(async () => {
        const r = await fetch(`${base}/bao-tri/tat-han`, form({}));
        expect(r.status).toBe(200);
        ask = await r.text();
      });
      expect(ask).toContain("DA CHEP");
      expect(restarted).toBe(0);
      expect((await fetch(`${base}/bao-tri/tat-han`, form({ typed: "da chep" }))).status).toBe(200);
      expect(service).toEqual(["disable", "stop"]);
      expect(restarted).toBe(1);
    } finally {
      await admin.close();
    }
  });
});

describe("machine move when disabling the service fails", () => {
  it("makes the move all the same, and Tắt hẳn still stops the service and says it is not off for good", async () => {
    const bot = await makeBot();
    await bot.start();
    const machine = loadMachineConfig(dir);
    const real = createHost(machine, dir, { warn: () => {} });
    const host = { ...real, service: { ...real.service, disable: () => Promise.reject(new Error("access denied")) } };
    const admin = await startAdminForBot({
      bot, channel, host, machine: bot.services.machine, dataDir: dir, clock, version: "0.1.0-test", fetchImpl: fakeFetch,
      pack: fixturePack, qr: createQrHolder(clock), loadOptions: () => ({ pack: fixturePack, assetsRoot, clock, log: { info() {}, warn() {}, error() {} }, ai: new FakeAi() }), port: 0,
      requestRestart: () => {},
    });
    try {
      const token = readFileSync(join(dir, "config", "admin-token"), "utf8").trim();
      const base = `http://127.0.0.1:${admin.port}`;
      const login = await fetch(`${base}/?t=${token}`, { redirect: "manual" });
      const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      const csrf = /lgl_csrf=([0-9a-f]+)/.exec(cookie)![1]!;
      const body = new URLSearchParams({ _csrf: csrf, passphrase: "matkhau-dai-123", passphrase2: "matkhau-dai-123", typed: "CHUYEN MAY" }).toString();
      expect((await fetch(`${base}/bao-tri/chuyen-may`, { method: "POST", redirect: "manual", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body })).status).toBe(303);
      expect(existsSync(join(dir, "MOVED.txt"))).toBe(true);
      expect(bot.status().phase).toBe("stopped");
      const page = await (await fetch(`${base}/`, { headers: { cookie } })).text();
      expect(page).toContain("Đã tạo tệp chuyển máy. Bot đã dừng trên máy này.");
      await (await fetch(`${base}/bao-tri/tep-chuyen-may/tai-ve`, { headers: { cookie } })).arrayBuffer();
      const ask = new URLSearchParams({ _csrf: csrf }).toString();
      await vi.waitFor(async () => expect((await fetch(`${base}/bao-tri/tat-han`, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: ask })).status).toBe(200));
      const off = new URLSearchParams({ _csrf: csrf, typed: "COPIED" }).toString();
      const done = await fetch(`${base}/bao-tri/tat-han`, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: off });
      expect(await done.text()).toContain("Chưa tắt hẳn được");
    } finally {
      await admin.close();
    }
  });
});

describe("machine move when the bot cannot be stopped either", () => {
  it("raises a critical alert and tells cô to message Tri instead of handing out the file", async () => {
    const real = await makeBot();
    await real.start();
    const bot = { ...real, stop: () => Promise.reject(new Error("stuck")) };
    const machine = loadMachineConfig(dir);
    const h = createHost(machine, dir, { warn: () => {} });
    const host = { ...h, service: { ...h.service, disable: () => Promise.reject(new Error("access denied")) } };
    const admin = await startAdminForBot({
      bot, channel, host, machine: real.services.machine, dataDir: dir, clock, version: "0.1.0-test", fetchImpl: fakeFetch,
      pack: fixturePack, qr: createQrHolder(clock), loadOptions: () => ({ pack: fixturePack, assetsRoot, clock, log: { info() {}, warn() {}, error() {} }, ai: new FakeAi() }), port: 0,
      requestRestart: () => {},
    });
    try {
      const token = readFileSync(join(dir, "config", "admin-token"), "utf8").trim();
      const base = `http://127.0.0.1:${admin.port}`;
      const login = await fetch(`${base}/?t=${token}`, { redirect: "manual" });
      const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      const csrf = /lgl_csrf=([0-9a-f]+)/.exec(cookie)![1]!;
      const body = new URLSearchParams({ _csrf: csrf, passphrase: "matkhau-dai-123", passphrase2: "matkhau-dai-123", typed: "CHUYEN MAY" }).toString();
      expect((await fetch(`${base}/bao-tri/chuyen-may`, { method: "POST", redirect: "manual", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body })).status).toBe(303);
      const page = await (await fetch(`${base}/`, { headers: { cookie } })).text();
      expect(page).toContain("Bot trên máy này vẫn đang chạy");
      expect(page).toContain("Nhắn Tri ngay");
      expect(page).not.toContain("Tải tệp chuyển máy về");
      expect(real.services.db.prepare("SELECT level FROM alerts WHERE key = 'move.stop-failed'").all()).toEqual([{ level: "critical" }]);
    } finally {
      await admin.close();
      await real.stop();
    }
  });
});

describe("a bot started on a moved folder", () => {
  const freePort = (): Promise<number> =>
    new Promise((resolve) => {
      const s = createServer();
      s.listen(0, "127.0.0.1", () => {
        const port = (s.address() as { port: number }).port;
        s.close(() => resolve(port));
      });
    });

  it("serves only the move page (so the file can still be taken after a restart) and exits 2", async () => {
    mkdirSync(join(dir, "backups"), { recursive: true });
    writeFileSync(join(dir, "backups", "linglot-move-20261218T020000.lglbk"), "LGLBK1 encrypted");
    writeFileSync(join(dir, "MOVED.txt"), "đã chuyển");
    const port = await freePort();
    let shutdown: () => void = () => {};
    const out: string[] = [];
    const run = runCli(["start"], {
      out: (l) => void out.push(l), err: (l) => void out.push(l), root: dir, dataDir: dir, assetsRoot, version: "0.1.0-test", clock, fetchImpl: fakeFetch, pack: fixturePack, ai: new FakeAi(),
      launcher: new FakeLauncherLink(false), createHost: (m) => createHost(m, dir, { warn: () => {} }),
      createChannel: (): Channel => {
        throw new Error("no channel on a moved folder");
      },
      adminClient: (): AdminClient => new FakeAdminClient(), adminPort: port, confirm: () => Promise.resolve(false), askSecret: () => Promise.resolve(""),
      waitForShutdown: () => new Promise<void>((r) => (shutdown = r)),
    });
    const base = `http://127.0.0.1:${port}`;
    await vi.waitFor(async () => expect((await fetch(`${base}/api/whoami?nonce=${"ab".repeat(16)}`)).status).toBe(200));
    const token = readFileSync(join(dir, "config", "admin-token"), "utf8").trim();
    const login = await fetch(`${base}/?t=${token}`, { redirect: "manual" });
    const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const page = await (await fetch(`${base}/cai-dat`, { headers: { cookie } })).text();
    expect(page).toContain("Đã tạo tệp chuyển máy");
    const file = await fetch(`${base}/bao-tri/tep-chuyen-may/tai-ve`, { headers: { cookie } });
    expect(file.status).toBe(200);
    expect(await file.text()).toBe("LGLBK1 encrypted");
    const csrf = /lgl_csrf=([0-9a-f]+)/.exec(cookie)![1]!;
    await vi.waitFor(async () => expect((await fetch(`${base}/bao-tri/tat-han`, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: `_csrf=${csrf}` })).status).toBe(200));
    expect((await fetch(`${base}/bao-tri/tat-han`, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: `_csrf=${csrf}&typed=DA+CHEP` })).status).toBe(200);
    expect(await run).toBe(2);
    shutdown();
  });
});

describe("command line", () => {
  let out: string[];
  let err: string[];
  let shutdown: () => void;
  const env = (over: Partial<CliEnv> = {}): CliEnv => ({
    out: (l) => void out.push(l),
    err: (l) => void err.push(l),
    root: dir, dataDir: dir, assetsRoot, version: "0.1.0-test", clock, fetchImpl: fakeFetch, pack: fixturePack, ai: new FakeAi(),
    launcher: new FakeLauncherLink(false),
    createHost: (m) => createHost(m, dir, { warn: () => {} }),
    createChannel: (): Channel => {
      throw new Error("tests never connect to Zalo");
    },
    adminClient: (): AdminClient => new FakeAdminClient(),
    adminPort: false,
    confirm: () => Promise.resolve(false),
    askSecret: () => Promise.resolve(""),
    waitForShutdown: () => new Promise<void>((r) => (shutdown = r)),
    ...over,
  });
  beforeEach(() => {
    out = [];
    err = [];
  });

  it("admin set-password and reset-password work on the data folder from the console only", async () => {
    const asked = ["correct horse", "correct horse"];
    expect(await runCli(["admin", "set-password"], env({ askSecret: () => Promise.resolve(asked.shift() ?? "") }))).toBe(0);
    const store = new PasswordStore(join(dir, "config"));
    expect(store.verify("correct horse")).toBe(true);
    expect(await runCli(["admin", "set-password"], env())).toBe(64);
    expect(await runCli(["admin", "reset-password"], env())).toBe(0);
    const code = /One-time code: ([A-Z2-7]{5}-[A-Z2-7]{5})/.exec(out.join("\n"))?.[1] ?? "";
    expect(store.useResetCode(code, clock.now())).toBe("ok");
    expect(await runCli(["admin", "nope"], env())).toBe(64);
  });

  it("settings reset removes an override Tri set: through the running bot's API, or directly under the lock when none runs", async () => {
    const bot = await makeBot();
    bot.services.settings.setOverride("archive", "familyText", true, "tri", "đã báo phụ huynh");
    await bot.stop();
    expect(await runCli(["settings", "reset"], env())).toBe(64);
    expect(await runCli(["settings", "reset", "archive.nope"], env())).toBe(1);
    expect(await runCli(["settings", "reset", "archive.familyText"], env())).toBe(0);
    expect(out.join("\n")).toContain("Đã đặt lại archive.familyText về mặc định (trước đó: true). Có hiệu lực khi bot chạy lại.");
    const db = openDatabase(join(dir, "db", "linglot.sqlite"));
    try {
      expect(db.prepare("SELECT COUNT(*) AS n FROM settings_override").get()).toEqual({ n: 0 });
      expect((db.prepare("SELECT actor, args_json FROM audit WHERE action = 'settings.change'").all() as { actor: string; args_json: string }[]).map((r) => [r.actor, JSON.parse(r.args_json) as unknown])).toEqual([["cli", { scope: "archive", path: "familyText", old: true, new: null }]]);
    } finally {
      db.close();
    }
    const api = new FakeAdminClient({ state: "down" }, { state: "ok", old: 1200 });
    expect(await runCli(["settings", "reset", "outbox.globalPerDay", "--class", "B1.7"], env({ adminClient: () => api }))).toBe(0);
    expect(api.resets).toEqual([{ scope: "outbox", path: "globalPerDay", classId: "B1.7" }]);
  });

  it("settings reset refuses while another bot holds the lock (3), on a moved folder (2), and says so for a moved page's 503", async () => {
    const bot = await makeBot();
    bot.services.settings.setOverride("archive", "familyText", true, "tri", "đã báo phụ huynh");
    await bot.stop();
    const lock = acquireBotLock(dir, { startedAt: clock.now().toISOString() });
    try {
      expect(await runCli(["settings", "reset", "archive.familyText"], env())).toBe(3);
      expect(err.join("\n")).toContain("Bảng điều khiển không trả lời");
    } finally {
      lock.release();
    }
    writeFileSync(join(dir, "MOVED.txt"), "đã chuyển");
    expect(await runCli(["settings", "reset", "archive.familyText"], env())).toBe(2);
    expect(err.join("\n")).toContain("đã chuyển sang máy khác (có MOVED.txt); không đổi cài đặt ở đây");
    const moved = new FakeAdminClient({ state: "down" }, { state: "moved" });
    expect(await runCli(["settings", "reset", "archive.familyText"], env({ adminClient: () => moved }))).toBe(2);
    expect(err.join("\n")).toContain("Thư mục này đã chuyển máy");
    const db = openDatabase(join(dir, "db", "linglot.sqlite"));
    try {
      expect(db.prepare("SELECT COUNT(*) AS n FROM settings_override").get()).toEqual({ n: 1 });
    } finally {
      db.close();
    }
  });

  it("check reports the 503 of a moved folder's page in words", async () => {
    expect(await runCli(["check"], env({ adminClient: () => new FakeAdminClient({ state: "refused", status: 503 }) }))).toBe(1);
    expect(err.join("\n")).toContain("Thư mục này đã chuyển máy");
  });

  it("start refuses a moved data folder", async () => {
    writeFileSync(join(dir, "MOVED.txt"), "đã chuyển");
    expect(await runCli(["start", "--fake-channel"], env())).toBe(2);
    expect(err.join("\n")).toContain("MOVED.txt");
  });

  it("start runs with the fake channel until shutdown, and a second start on the same data is refused", async () => {
    const first = runCli(["start", "--fake-channel"], env());
    await clock.advance(1);
    for (let i = 0; i < 50 && !out.some((l) => l.includes("đang chạy")); i++) await new Promise((r) => setTimeout(r, 20));
    expect(out.join("\n")).toContain("đang chạy");
    expect(await runCli(["start", "--fake-channel"], env({ waitForShutdown: () => Promise.resolve() }))).toBe(3);
    expect(err.join("\n")).toContain("Đã có một bot khác đang chạy");
    shutdown();
    expect(await first).toBe(0);
    expect(existsSync(join(dir, "bot.lock"))).toBe(false);
  });

  it("self-test passes a clean data folder and fails naming an override that is no longer valid", async () => {
    mkdirSync(join(dir, "db"), { recursive: true });
    const db = openDatabase(join(dir, "db", "linglot.sqlite"));
    migrateDatabase(db, { pack: fixturePack, clock, log: { info: () => {}, warn: () => {}, error: () => {} }, ai: new FakeAi(), assetsRoot });
    db.close();
    expect(await runCli(["self-test", "--data", dir], env())).toBe(0);
    expect(out.at(-1)).toBe("Tự kiểm tra: ĐẠT.");

    const db2 = openDatabase(join(dir, "db", "linglot.sqlite"));
    db2.prepare("INSERT INTO settings_override (scope, path, class_id, value_json, set_by, reason, set_at) VALUES ('fixture-status', 'replyAt', '', '\"tám giờ\"', 'cô Hà', 'thử', 'x')").run();
    db2.close();
    out = [];
    expect(await runCli(["self-test", "--data", dir], env())).toBe(1);
    expect(out.join("\n")).toContain("fixture-status.replyAt");
  });

  it("check refuses without a running bot, also with --allow-signin on a real machine or unconfirmed", async () => {
    expect(await runCli(["check"], env())).toBe(1);
    expect(err).toEqual([CHECK_REFUSAL_VI]);
    writeMachine("host: windows-service\n");
    expect(await runCli(["check", "--allow-signin"], env())).toBe(1);
    writeMachine("host: dev\n");
    err = [];
    expect(await runCli(["check", "--allow-signin"], env())).toBe(1);
    expect(err.join("\n")).toContain("Chưa xác nhận");
  });

  it("check prints the running bot's results", async () => {
    const admin = new FakeAdminClient({ state: "ok", results: [{ id: "start-status", ok: true, detailVi: "đã kết nối" }] });
    expect(await runCli(["check"], env({ adminClient: () => admin }))).toBe(0);
    expect(out).toEqual(["✓ start-status: đã kết nối"]);
  });

  it("migrate --dry-run changes nothing; migrate applies and backs up first", async () => {
    mkdirSync(join(dir, "db"), { recursive: true });
    openDatabase(join(dir, "db", "linglot.sqlite")).close();
    expect(await runCli(["migrate", "--dry-run"], env())).toBe(0);
    expect(out[0]).toMatch(/^Sẽ chạy \d+ bản cập nhật/);
    const count = (): number => {
      const db = openDatabase(join(dir, "db", "linglot.sqlite"));
      try {
        return (db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = '_migrations'").get() as { n: number }).n;
      } finally {
        db.close();
      }
    };
    expect(count()).toBe(0);
    out = [];
    expect(await runCli(["migrate"], env())).toBe(0);
    expect(out[0]).toContain("pre-migrate-");
    expect(count()).toBe(1);
    out = [];
    expect(await runCli(["migrate"], env())).toBe(0);
    expect(out.at(-1)).toBe("Không có bản cập nhật cơ sở dữ liệu nào đang chờ.");
  });

  it("migrate exits 4 and leaves the database alone when its own backup cannot be made", async () => {
    mkdirSync(join(dir, "db"), { recursive: true });
    openDatabase(join(dir, "db", "linglot.sqlite")).close();
    writeFileSync(join(dir, "backups"), "a file where the backups folder should be");
    const before = readFileSync(join(dir, "db", "linglot.sqlite"));
    expect(await runCli(["migrate"], env())).toBe(4);
    expect(readFileSync(join(dir, "db", "linglot.sqlite")).equals(before)).toBe(true);
    expect(err.join("\n")).toContain("chưa thay đổi");
  });

  it("migrate refuses (exit 5) and creates nothing when the database is missing on a machine that had one", async () => {
    writeFileSync(join(dir, "db-created"), "2026-12-01T00:00:00.000Z\n");
    expect(await runCli(["migrate"], env())).toBe(5);
    expect(existsSync(join(dir, "db", "linglot.sqlite"))).toBe(false);
    expect(err.join("\n")).toContain("Cơ sở dữ liệu của bot bị mất");
    expect(err.join("\n")).toContain("The bot's database is missing");
  });

  it("lists features with their modes", async () => {
    expect(await runCli(["features"], env())).toBe(0);
    expect(out.join("\n")).toContain("- fixture-status 1.0.0 — Trạng thái thử: nháp");
    expect(await runCli(["nope"], env())).toBe(64);
  });

  it("simulate refuses anything that could reach real data or Zalo", async () => {
    for (const args of [["--data", dir], ["--i-stopped-production"], ["--allow-signin"], ["--dry-run"], ["--fake-channel"], ["--days", "2"], ["thêm"]]) {
      err = [];
      expect(await runCli(["simulate", ...args], env())).toBe(64);
      expect(err.join("\n")).not.toBe("");
    }
    expect(out.join("\n")).not.toContain("Kết quả");
  });

  it("makes a manual backup", async () => {
    mkdirSync(join(dir, "db"), { recursive: true });
    openDatabase(join(dir, "db", "linglot.sqlite")).close();
    expect(await runCli(["backup"], env())).toBe(0);
    expect(out[0]).toMatch(/linglot-manual-\d{8}-\d{6}\.tar\.gz/);
    expect(readFileSync(join(dir, "config", "machine.yaml"), "utf8")).toContain("dev");
  });

  it("start with a bad machine.yaml exits 1 and leaves a failed health.json with the reason", async () => {
    writeMachine("adminPort: \"không phải số\"\n");
    expect(await runCli(["start", "--fake-channel"], env())).toBe(1);
    const hb = readHeartbeat(join(dir, "health.json"));
    expect(hb?.phase).toBe("failed");
    expect(hb?.reasonVi).toMatch(/^Không đọc được tệp cấu hình máy \(machine\.yaml\)/);
    expect(err.join("\n")).toContain("machine.yaml");
  });

  it("start on an installed computer with an empty machine.yaml exits 1, never runs as dev, and tries Telegram with the machine's keys", async () => {
    mkdirSync(join(dir, "bin", "service"), { recursive: true });
    writeFileSync(join(dir, "bin", "service", "LinglotAssistant.exe"), "winsw");
    writeMachine("");
    const hosts: string[] = [];
    expect(await runCli(["start", "--fake-channel"], env({ createHost: (m) => (hosts.push(m.host), createHost({ ...m, host: "dev" }, dir, { warn: () => {} })) }))).toBe(1);
    expect(hosts).toEqual(["windows-service"]); // only for the alert's keys; no bot was built
    expect(readHeartbeat(join(dir, "health.json"))?.reasonVi).toContain("Cai dat Linglot.cmd");
  });

  it("start on a moved folder exits 2 and says why in health.json", async () => {
    writeFileSync(join(dir, "MOVED.txt"), "đã chuyển");
    expect(await runCli(["start", "--fake-channel"], env())).toBe(2);
    expect(readHeartbeat(join(dir, "health.json"))).toMatchObject({ phase: "failed", reasonVi: expect.stringContaining("MOVED.txt") as unknown });
  });

  it("start --dry-run runs on a copy and never writes to the live data folder", async () => {
    mkdirSync(join(dir, "db"), { recursive: true });
    const db = openDatabase(join(dir, "db", "linglot.sqlite"));
    migrateDatabase(db, { pack: fixturePack, clock, log: { info: () => {}, warn: () => {}, error: () => {} }, ai: new FakeAi(), assetsRoot });
    db.close();
    const snapshot = (): string => listTree(dir).map((f) => `${f}:${createHash("sha256").update(readFileSync(join(dir, f))).digest("hex")}`).join("\n");
    const before = snapshot();
    const run = runCli(["start", "--dry-run", "--fake-channel"], env());
    for (let i = 0; i < 100 && !out.some((l) => l.includes("đang chạy")); i++) await new Promise((r) => setTimeout(r, 20));
    expect(out.join("\n")).toContain("(chạy thử: không gửi gì)");
    const copy = /bản sao dữ liệu: (.+?) \(/.exec(out[0] ?? "")?.[1];
    expect(copy && existsSync(join(copy, "health.json"))).toBe(true);
    expect(snapshot().split("\n")).toEqual(before.split("\n"));
    shutdown();
    expect(await run).toBe(0);
    expect(snapshot()).toBe(before);
    expect(existsSync(copy!)).toBe(false);
  });

  it("refuses a dry run with the real channel while the real bot holds the lock or beats", async () => {
    const lock = acquireBotLock(dir, { startedAt: clock.now().toISOString() });
    try {
      expect(await runCli(["start", "--dry-run"], env())).toBe(3);
    } finally {
      lock.release();
    }
    writeHeartbeat(join(dir, "health.json"), {
      at: new Date(clock.now().getTime() - 60_000).toISOString(), version: "1", pid: 424_242, phase: "needs-qr",
      channel: { connected: false }, queue: { queued: 0, drafts: 0 }, features: { loaded: [], failed: [] },
    });
    expect(await runCli(["start", "--dry-run"], env())).toBe(3);
    expect(err).toEqual([DRY_RUN_REFUSED_VI, DRY_RUN_REFUSED_VI]);
  });

  it("a dry run with the real channel holds the live lock while it runs, so the real bot cannot sign in beside it", async () => {
    const run = runCli(["start", "--dry-run"], env({ createChannel: (): Channel => new FakeChannel({ clock }) }));
    for (let i = 0; i < 100 && !out.some((l) => l.includes("đang chạy")); i++) await new Promise((r) => setTimeout(r, 20));
    expect(out.join("\n")).toContain("(chạy thử: không gửi gì)");
    expect(() => acquireBotLock(dir, { startedAt: new Date(clock.now().getTime() + 30 * 60_000).toISOString(), pid: 424_242 })).toThrow(BotLockedError);
    shutdown();
    expect(await run).toBe(0);
    expect(existsSync(join(dir, "bot.lock"))).toBe(false);
  });

  it("check says a running bot rejected the token instead of offering to sign in", async () => {
    expect(await runCli(["check", "--allow-signin"], env({ adminClient: () => new FakeAdminClient({ state: "refused", status: 401 }) }))).toBe(1);
    expect(err.join("\n")).toContain("Bot đang chạy nhưng từ chối kết nối (sai mã)");
  });

  it("migrate refuses a moved folder (2) and a running bot (3); restore refuses a running bot (3)", async () => {
    const lock = acquireBotLock(dir, { startedAt: clock.now().toISOString() });
    try {
      expect(await runCli(["migrate"], env())).toBe(3);
      expect(await runCli(["restore", join(dir, "x.tar.gz")], env())).toBe(3);
    } finally {
      lock.release();
    }
    writeFileSync(join(dir, "MOVED.txt"), "đã chuyển");
    expect(await runCli(["migrate"], env())).toBe(2);
  });
});

function listTree(root: string, rel = ""): string[] {
  const out: string[] = [];
  for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
    const p = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listTree(root, p));
    else out.push(p);
  }
  return out.sort();
}

describe("run-time import graph", () => {
  it("loading the start command does not load the test runner", () => {
    const startUrl = pathToFileURL(fileURLToPath(new URL("../dist/cli/start.js", import.meta.url))).href;
    const code = [
      "import { registerHooks } from 'node:module';",
      "const seen = [];",
      "registerHooks({ resolve(s, c, next) { const r = next(s, c); seen.push(r.url); return r; } });",
      `await import(${JSON.stringify(startUrl)});`,
      "console.log(JSON.stringify({ n: seen.length, vitest: seen.filter((u) => /vitest/.test(u)) }));",
    ].join("\n");
    const result = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8" })) as { n: number; vitest: string[] };
    expect(result.n).toBeGreaterThan(10);
    expect(result.vitest).toEqual([]);
  });
});
