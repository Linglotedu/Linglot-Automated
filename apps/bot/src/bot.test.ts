import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  defineAction, defineFeature, definePack, loadMachineConfig, migrateDatabase, openDatabase, readHeartbeat, vnDate,
  type Channel, type FeatureDef, type PackDef,
} from "@linglot/core";
import { createHost } from "@linglot/host";
import { BotRefusedError, compose, FakeLauncherLink, type Bot } from "@linglot/runtime";
import { FakeAi, FakeChannel, FakeClock } from "@linglot/testkit";
import { FakeAdminClient, type AdminClient } from "./cli/admin-client.js";
import { devCoreFolder, type CliEnv } from "./cli/env.js";
import { CHECK_REFUSAL_VI } from "./cli/check.js";
import { runCli } from "./cli/run.js";

const CONTROL = "g-dieu-hanh";
const BQL = "bql-lan";
const assetsRoot = devCoreFolder();

/** A tiny pack: one feature with a "trạng thái" action, its intent and one setting. */
const statusFeature: FeatureDef = defineFeature({
  id: "fixture-status",
  version: "1.0.0",
  title: { vi: "Trạng thái thử", en: "Fixture status" },
  source: [],
  defaultMode: "shadow",
  settings: { schema: z.object({ replyAt: z.string().regex(/^\d\d:\d\d$/) }), defaults: { replyAt: "08:00" } },
  actions: [
    defineAction({
      id: "fixture-status/status", feature: "fixture-status", args: z.object({}), permission: ["role:bql"],
      idempotencyKey: () => "status-once",
      run: () => Promise.resolve({ messageVi: "Bot vẫn chạy tốt." }),
    }),
  ],
  intents: [{ action: "fixture-status/status", feature: "fixture-status", patterns: [/^trang thai$/], args: () => ({}) }],
});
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
  const machine = loadMachineConfig(dir);
  const bot = await compose({
    dataDir: dir, root: dir, host: createHost(machine, dir, { warn: () => {} }), channel, ai: new FakeAi(), clock, dryRun: false,
    pack: fixturePack, assetsRoot, fetchImpl: fakeFetch, launcher: new FakeLauncherLink(false), random: () => 0.5, ...over,
  });
  bots.push(bot);
  return bot;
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

  it("holds family sends at start when the clock is off", async () => {
    const off = (() => Promise.resolve(new Response(null, { headers: { date: new Date(clock.now().getTime() - 10 * 60_000).toUTCString() } }))) as unknown as typeof fetch;
    const bot = await makeBot({ fetchImpl: off });
    await bot.start();
    await bot.services.checkClock();
    expect(bot.status().familyHold).toBe("đồng hồ máy nhanh 10 phút");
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
    confirm: () => Promise.resolve(false),
    askSecret: () => Promise.resolve(""),
    waitForShutdown: () => new Promise<void>((r) => (shutdown = r)),
    ...over,
  });
  beforeEach(() => {
    out = [];
    err = [];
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
    expect(await runCli(["start", "--fake-channel"], env({ waitForShutdown: () => Promise.resolve() }))).toBe(2);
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
    const admin = new FakeAdminClient({ reachable: true, results: [{ id: "start-status", ok: true, detailVi: "đã kết nối" }] });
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

  it("lists features with their modes, and says simulate is not available yet", async () => {
    expect(await runCli(["features"], env())).toBe(0);
    expect(out.join("\n")).toContain("- fixture-status 1.0.0 — Trạng thái thử: nháp");
    expect(await runCli(["simulate", "--days", "7"], env())).toBe(2);
    expect(await runCli(["nope"], env())).toBe(64);
  });

  it("makes a manual backup", async () => {
    mkdirSync(join(dir, "db"), { recursive: true });
    openDatabase(join(dir, "db", "linglot.sqlite")).close();
    expect(await runCli(["backup"], env())).toBe(0);
    expect(out[0]).toMatch(/linglot-manual-\d{8}-\d{6}\.tar\.gz/);
    expect(readFileSync(join(dir, "config", "machine.yaml"), "utf8")).toContain("dev");
  });
});
