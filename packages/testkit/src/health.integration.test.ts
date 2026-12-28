import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  applyOutboxLimits, Archive, coreMigrations, createCoreMaintenance, defineFeature, definePack, dropTestLimitOverrides, migrate, migrateDatabase,
  offlinePlatform, openDatabase, runSelfTest, SMALL_OUTBOX_LIMITS, type AlertInput, type Db, type FeatureDef,
} from "@linglot/core";
import { FakeAi } from "./fake-ai.js";
import { FakeClock } from "./fake-clock.js";

const coreRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "core");
const log = { info: () => {}, warn: () => {}, error: () => {} };
let dir: string;
let clock: FakeClock;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dữ liệu thử nghiệm-"));
  clock = new FakeClock(new Date("2026-12-18T03:00:00Z"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const demo = (over: Partial<FeatureDef> = {}): FeatureDef =>
  defineFeature({
    id: "demo", version: "1.0.0", title: { vi: "Thử", en: "Demo" }, source: [], defaultMode: "shadow",
    settings: { schema: z.object({ postAt: z.string().regex(/^\d\d:\d\d$/) }), defaults: { postAt: "20:00" } },
    migrations: [{ owner: "demo", id: "001", sql: "CREATE TABLE f_demo_x (a TEXT)" }],
    ...over,
  });
const opts = (features: FeatureDef[]) => ({
  pack: definePack({ id: "demo-pack", migrations: [], services: () => ({}), features }),
  clock, log, ai: new FakeAi(), assetsRoot: coreRoot,
});

function makeDataDir(features: FeatureDef[]): Db {
  mkdirSync(join(dir, "db"), { recursive: true });
  mkdirSync(join(dir, "config"), { recursive: true });
  writeFileSync(join(dir, "config", "machine.yaml"), "host: dev\n");
  const db = openDatabase(join(dir, "db", "linglot.sqlite"));
  migrateDatabase(db, opts(features));
  return db;
}

describe("runSelfTest", () => {
  it("passes a pack and a data folder whose overrides still fit, migrating only a copy", async () => {
    const db = makeDataDir([]);
    db.prepare("INSERT INTO settings_override (scope, path, class_id, value_json, set_by, reason, set_at) VALUES ('core-maintenance', 'archiveDays', '', '400', 'a', 'b', 'c')").run();
    db.close();
    const run = await runSelfTest({ ...opts([demo()]), dataDir: dir });
    expect(run.ok).toBe(true);
    expect(run.migrations?.applied).toEqual(["demo/001"]);
    expect(run.linesVi.at(-1)).toBe("Tự kiểm tra: ĐẠT.");
    const live = openDatabase(join(dir, "db", "linglot.sqlite"));
    expect(live.prepare("SELECT COUNT(*) AS n FROM _migrations WHERE owner = 'demo'").get()).toEqual({ n: 0 });
    live.close();
  });

  it("fails and names the setting when a stored override is no longer valid", async () => {
    const db = makeDataDir([demo()]);
    db.prepare("INSERT INTO settings_override (scope, path, class_id, value_json, set_by, reason, set_at) VALUES ('demo', 'postAt', '', '\"8 giờ tối\"', 'a', 'b', 'c')").run();
    db.close();
    const run = await runSelfTest({ ...opts([demo()]), dataDir: dir });
    expect(run.ok).toBe(false);
    expect(run.linesVi.join("\n")).toContain("demo.postAt");
    expect(run.linesVi.at(-1)).toBe("Tự kiểm tra: KHÔNG ĐẠT (1 lỗi).");
  });

  it("only warns about overrides of a feature that no longer exists", async () => {
    const db = makeDataDir([demo()]);
    db.prepare("INSERT INTO settings_override (scope, path, class_id, value_json, set_by, reason, set_at) VALUES ('demo', 'postAt', '', '\"19:00\"', 'a', 'b', 'c')").run();
    db.close();
    const run = await runSelfTest({ ...opts([]), dataDir: dir });
    expect(run.ok).toBe(true);
    expect(run.linesVi.some((l) => l.startsWith("! ") && l.includes("demo.postAt"))).toBe(true);
  });

  it("works without a data folder and reports a broken feature", async () => {
    const run = await runSelfTest(opts([demo({ settings: { schema: z.object({ n: z.number() }), defaults: { n: "x" } } })]));
    expect(run.ok).toBe(false);
    expect(run.linesVi[0]).toContain("✓ Tính năng core-maintenance");
    expect(run.linesVi.join("\n")).toContain("✗ Tính năng demo: không nạp được.");
  });
});

const overrides = (db: Db): { scope: string; path: string; set_by: string }[] =>
  db.prepare("SELECT scope, path, set_by FROM settings_override ORDER BY scope, path").all() as { scope: string; path: string; set_by: string }[];

describe("the machine's database keeps no test limits", () => {
  it("offlinePlatform stores no override", () => {
    const db = openDatabase(":memory:");
    migrate(db, coreMigrations({ assetsRoot: coreRoot }), { clock, ownerOrder: ["core"] });
    offlinePlatform(db, opts([]));
    expect(overrides(db)).toEqual([]);
    db.close();
  });

  it("migrate and self-test leave settings_override of the live database empty", async () => {
    const db = makeDataDir([demo()]);
    expect(overrides(db)).toEqual([]);
    db.close();
    expect((await runSelfTest({ ...opts([demo()]), dataDir: dir })).ok).toBe(true);
    const live = openDatabase(join(dir, "db", "linglot.sqlite"));
    migrateDatabase(live, opts([demo()]));
    expect(overrides(live)).toEqual([]);
    live.close();
  });

  it("migrate removes the test limits an earlier version left, and keeps what a person set", () => {
    const db = makeDataDir([]);
    const run = migrateDatabase(db, opts([]));
    applyOutboxLimits(run.settings, SMALL_OUTBOX_LIMITS);
    run.settings.setOverride("outbox", "globalPerMinute", 10, "admin-page", "faster");
    run.settings.setOverride("core-maintenance", "archiveDays", 400, "tri", "test limits");
    expect(overrides(db).filter((r) => r.set_by === "test").length).toBe(Object.keys(SMALL_OUTBOX_LIMITS).length - 1);

    migrateDatabase(db, opts([]));
    expect(overrides(db)).toEqual([
      { scope: "core-maintenance", path: "archiveDays", set_by: "tri" },
      { scope: "outbox", path: "globalPerMinute", set_by: "admin-page" },
    ]);
    expect(dropTestLimitOverrides(db)).toBe(0);
    db.close();
  });
});

describe("core maintenance", () => {
  let db: Db;
  let alerts: AlertInput[];
  let hold: (string | null)[];
  beforeEach(() => {
    db = openDatabase(join(dir, "a.db"));
    migrate(db, coreMigrations(), { clock, ownerOrder: ["core"] });
    alerts = [];
    hold = [];
  });
  afterEach(() => db.close());

  const maintenance = (date: () => string, probe?: () => Promise<{ ok: boolean; detail: string }>, freeBytes?: () => Promise<number>) =>
    createCoreMaintenance({
      dataDir: dir, db, clock, log, alerts: { raise: (a) => void alerts.push(a) }, archive: new Archive(db, clock),
      channel: { status: () => ({ connected: true }) }, groups: () => [],
      settings: () => ({ archiveDays: 365, logDays: 90, maxClockDriftMinutes: 2, readOldMessages: false }),
      backupCopyDir: () => undefined, getSecret: () => Promise.resolve(undefined), hasAiKey: () => Promise.resolve(true),
      ...(probe ? { aiProbe: probe } : {}),
      ...(freeBytes ? { freeBytes } : {}),
      fetchImpl: (() => Promise.resolve(new Response(null, { headers: { date: date() } }))) as unknown as typeof fetch,
      holdFamily: (r) => void hold.push(r),
    });

  it("holds family sends and warns while the clock is off by more than 2 minutes, and releases when it is right", async () => {
    let remote = new Date(clock.now().getTime() - 5 * 60_000);
    const m = maintenance(() => remote.toUTCString());
    await m.checkClock();
    expect(hold).toEqual(["đồng hồ máy nhanh 5 phút"]);
    expect(alerts.map((a) => [a.level, a.key])).toEqual([["warn", "clock.drift"]]);
    remote = clock.now();
    await m.checkClock();
    expect(hold).toEqual(["đồng hồ máy nhanh 5 phút", null]);
  });

  it("declares the nightly backup, purge, integrity, AI probe and clock jobs; the AI probe warns when it fails", async () => {
    const m = maintenance(() => clock.now().toUTCString(), () => Promise.resolve({ ok: false, detail: "401" }));
    expect(m.feature.jobs?.map((j) => j.id)).toEqual(["nightly-backup", "old-messages", "purge", "integrity", "ai-probe", "clock-check"]);
    await m.feature.jobs!.find((j) => j.id === "ai-probe")!.run({} as never, { scheduledFor: clock.now(), late: false });
    expect(alerts.map((a) => a.key)).toEqual(["ai.probe"]);
    expect(createCoreMaintenance().feature.jobs).toEqual([]);
  });

  it("the purge drops the record of turns when the logs of that time go, and drafts after a day", async () => {
    const turn = (days: number): void => void db.prepare("INSERT INTO intent_log (at, kind, outcome) VALUES (?, 'turn', ?)").run(new Date(clock.now().getTime() - days * 86_400_000).toISOString(), `${days} days`);
    turn(91);
    turn(89);
    const draft = (id: string, hours: number): void => {
      const at = new Date(clock.now().getTime() - hours * 3_600_000).toISOString();
      db.prepare("INSERT INTO outbox (id, thread_id, thread_kind, message_json, priority, idempotency_key, part_group, feature, correlation_id, state, created_at, updated_at) VALUES (?, 'g', 'group', '{}', 1, ?, ?, 't', 'c', 'draft', ?, ?)").run(id, id, id, at, at);
    };
    draft("old", 25);
    draft("new", 23);
    const job = maintenance(() => clock.now().toUTCString()).feature.jobs!.find((j) => j.id === "purge")!;
    await job.run({ settings: { get: () => ({ archiveDays: 365, logDays: 90 }) } } as never, { scheduledFor: clock.now(), late: false });
    expect(db.prepare("SELECT outcome FROM intent_log").all()).toEqual([{ outcome: "89 days" }]);
    expect(db.prepare("SELECT id FROM outbox").all()).toEqual([{ id: "new" }]);
  });

  it("the purge clears pictures after 30 days but never a book, and warns when the disk is nearly full all the same", async () => {
    const media = (path: string, days: number): string => {
      const file = join(dir, "media", path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, "x");
      const at = new Date(clock.now().getTime() - days * 86_400_000);
      utimesSync(file, at, at);
      return file;
    };
    const files = [media("chat-pages/old.png", 31), media("chat-pages/new.png", 29), media("kept/books/b1/p1.jpg", 400)];
    let free = 3.1 * 1024 ** 3;
    const job = maintenance(() => clock.now().toUTCString(), undefined, () => Promise.resolve(free)).feature.jobs!.find((j) => j.id === "purge")!;
    const purge = async (): Promise<unknown> => job.run({ settings: { get: () => ({ archiveDays: 365, logDays: 90 }) } } as never, { scheduledFor: clock.now(), late: false });
    await purge();
    expect(files.map((f) => existsSync(f))).toEqual([false, true, true]);
    expect(alerts).toEqual([]);
    free = 2.44 * 1024 ** 3;
    await purge();
    expect(alerts.map((a) => [a.level, a.key])).toEqual([["warn", "disk.low"]]);
    expect(alerts[0]?.detailVi).toContain("2,4 GB");
    expect(alerts[0]?.detailEn).toContain("2.4 GB");
  });

  it("warns once per AI outage, however many daily checks fail, and again after the AI came back and failed anew", async () => {
    let ok = false;
    const m = maintenance(() => clock.now().toUTCString(), () => (ok ? Promise.resolve({ ok: true, detail: "fine" }) : Promise.reject(new Error("503"))));
    const probe = m.feature.jobs!.find((j) => j.id === "ai-probe")!;
    const runHourly = async (hours: number): Promise<void> => {
      for (let h = 0; h < hours; h++) {
        await probe.run({} as never, { scheduledFor: clock.now(), late: false });
        await clock.advance(3_600_000);
      }
    };
    await runHourly(24);
    expect(alerts.map((a) => [a.level, a.key])).toEqual([["warn", "ai.probe"]]);
    ok = true;
    await runHourly(2);
    ok = false;
    await runHourly(3);
    expect(alerts.map((a) => a.key)).toEqual(["ai.probe", "ai.probe"]);
  });

  it("fails and says so when the pack's own self-test throws", async () => {
    const run = await runSelfTest({ ...opts([demo()]), pack: { ...opts([demo()]).pack, selfTest: () => Promise.reject(new Error("pdf library missing")) } });
    expect(run.ok).toBe(false);
    expect(run.linesVi.join("\n")).toContain("pdf library missing");
    expect(run.linesVi.at(-1)).toBe("Tự kiểm tra: KHÔNG ĐẠT (1 lỗi).");
  });
});
