import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  applyOutboxLimits, Archive, Broadcasts, coreMigrations, Directory, Dispatcher, Drafts, EventBus, Limiter, migrate, openDatabase, Outbox,
  registerOutboxSettings, SMALL_OUTBOX_LIMITS, SettingsRegistry, testModeAllowList, vnDate,
  type CoreEvents, type Db, type OutboxMode, type OutgoingMessage,
} from "@linglot/core";
import { FakeChannel } from "./fake-channel.js";
import { FakeClock } from "./fake-clock.js";

const SEC = 1000;
const vn = (hh: number, mm: number, day = 18) => vnDate(2026, 12, day, hh, mm);

let dir: string;
let db: Db;
let clock: FakeClock;
let channel: FakeChannel;
let outbox: Outbox;
let directory: Directory;
let dispatcher: Dispatcher;
let broadcasts: Broadcasts;
let drafts: Drafts;
let sentAt: { threadId: string; at: number }[];
let allowed: ReadonlySet<string> | undefined;
let modes: Record<string, OutboxMode>;
let settings: SettingsRegistry;

function build(start: Date): void {
  clock = new FakeClock(start);
  channel = new FakeChannel({ clock });
  settings = new SettingsRegistry(db, { now: () => clock.now(), logger: { warn: () => {} } });
  registerOutboxSettings(settings);
  applyOutboxLimits(settings, SMALL_OUTBOX_LIMITS);
  directory = new Directory(db, clock);
  const archive = new Archive(db, clock);
  const bus = new EventBus<CoreEvents>();
  sentAt = [];
  bus.on("send.done", (d) => {
    const item = outbox.get(d.outboxId);
    if (item) sentAt.push({ threadId: item.threadId, at: d.sentRef.at.getTime() });
  });
  outbox = new Outbox(db, { clock, settings, modeOf: (f) => modes[f] ?? "auto" });
  const limiter = new Limiter(db, { settings, lastIncomingAt: (t) => archive.lastIncomingAt(t) });
  dispatcher = new Dispatcher({ outbox, limiter, channel, directory, archive, bus, settings, clock, random: () => 0.5, allowedThreads: () => allowed });
  broadcasts = new Broadcasts(db, { outbox, clock, settings, random: () => 0.5 });
  drafts = new Drafts(db, { directory });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "linglot-broadcast-it-"));
  db = openDatabase(join(dir, "o.db"));
  allowed = undefined;
  modes = {};
  migrate(db, coreMigrations(), { clock: { now: () => vn(10, 0) }, ownerOrder: ["core"] });
  build(vn(10, 0));
});
afterEach(async () => {
  broadcasts.stop();
  await dispatcher.stop();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function groups(n: number, classId?: string): string[] {
  const ids = Array.from({ length: n }, (_, i) => `t${i + 1}`);
  for (const id of ids) {
    directory.upsertGroup({ zaloId: id, name: `Nhóm ${id}`, memberCount: 3 });
    directory.classifyGroup(id, { kind: "main", confidence: 0.9, evidence: { source: "rule", detail: "test", at: clock.now() }, ...(classId ? { classId } : {}) });
  }
  return ids;
}
const body = { text: "Thông báo thử nghiệm" };
const startAll = (): void => {
  dispatcher.start();
  broadcasts.start();
};
const create = (threadIds: string[], feature = "bc") => broadcasts.create({ threadIds, message: body, requestedBy: "u1", feature });
const sentTo = (): string[] => channel.sent.map((m) => m.threadId);

describe("broadcasts", () => {
  it("sends to 3 groups one at a time, a random gap (15-40 s) apart", async () => {
    const ids = groups(3);
    startAll();
    const r = create(ids);
    expect(r).toMatchObject({ needsConfirmation: false, finishesBefore2130: true });
    await clock.advance(5 * 60 * SEC);
    expect(sentTo()).toEqual(["t1", "t2", "t3"]);
    for (let i = 1; i < sentAt.length; i++) {
      const gap = (sentAt[i]!.at - sentAt[i - 1]!.at) / SEC;
      expect(gap).toBeGreaterThanOrEqual(15);
      expect(gap).toBeLessThanOrEqual(45);
    }
    expect(broadcasts.progress(r.id)).toEqual({ total: 3, sent: 3, skipped: 0, failed: 0, cancelled: 0 });
    expect(broadcasts.state(r.id)).toBe("done");
  });

  it("holds a broadcast to more than 5 groups until it is confirmed", async () => {
    const ids = groups(6);
    startAll();
    const r = create(ids);
    expect(r.needsConfirmation).toBe(true);
    await clock.advance(10 * 60 * SEC);
    expect(channel.sent).toHaveLength(0);
    expect(db.prepare("SELECT COUNT(*) AS n FROM outbox").get()).toEqual({ n: 0 });
    broadcasts.confirm(r.id, "bql1");
    await clock.advance(10 * 60 * SEC);
    expect(sentTo()).toEqual(ids);
  });

  it("cancel after 2 sends cancels the rest", async () => {
    const ids = groups(4);
    startAll();
    const r = create(ids);
    for (let i = 0; i < 30 && channel.sent.length < 2; i++) await clock.advance(5 * SEC);
    expect(channel.sent).toHaveLength(2);
    broadcasts.cancel(r.id, "bql1");
    await clock.advance(10 * 60 * SEC);
    expect(channel.sent).toHaveLength(2);
    expect(broadcasts.progress(r.id)).toEqual({ total: 4, sent: 2, skipped: 0, failed: 0, cancelled: 2 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE state = 'queued'").get()).toEqual({ n: 0 });
  });

  it("continues after a restart without sending anyone twice", async () => {
    const ids = groups(5);
    startAll();
    const r = create(ids);
    await clock.advance(50 * SEC);
    const before = sentTo();
    expect(before.length).toBeGreaterThanOrEqual(1);
    expect(before.length).toBeLessThan(5);
    broadcasts.stop();
    await dispatcher.stop();
    const alreadySent = [...before];
    build(clock.now());
    startAll();
    await clock.advance(10 * 60 * SEC);
    expect([...alreadySent, ...sentTo()]).toEqual(ids);
    expect(broadcasts.progress(r.id).sent).toBe(5);
  });

  it("relinks a row that was queued but never linked, without sending it again", async () => {
    const ids = groups(3);
    startAll();
    const r = create(ids);
    await clock.advance(10 * SEC);
    expect(sentTo()).toEqual(["t1"]);
    broadcasts.stop();
    await dispatcher.stop();
    // The crash window: the outbox row exists, the broadcast item has no link to it.
    db.prepare("UPDATE broadcast_items SET outbox_id = NULL WHERE broadcast_id = ? AND position = 0").run(r.id);
    const rowsBefore = db.prepare("SELECT COUNT(*) AS n FROM outbox").get();
    build(clock.now());
    startAll();
    await clock.advance(5 * 60 * SEC);
    expect(sentTo()).toEqual(["t2", "t3"]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM outbox").get()).toEqual({ n: (rowsBefore as { n: number }).n + 1 });
    expect(broadcasts.progress(r.id)).toMatchObject({ total: 3, sent: 3 });
  });

  it("marks a row left sending as uncertain at restart and goes on to the next thread, even if broadcasts start first", async () => {
    const ids = groups(3);
    startAll();
    const r = create(ids);
    await clock.advance(10 * SEC);
    expect(sentTo()).toEqual(["t1"]);
    broadcasts.stop();
    await dispatcher.stop();
    const second = db.prepare("SELECT outbox_id FROM broadcast_items WHERE broadcast_id = ? AND position = 1").get(r.id) as { outbox_id: string };
    db.prepare("UPDATE outbox SET state = 'sending' WHERE id = ?").run(second.outbox_id);
    build(clock.now());
    broadcasts.start();
    dispatcher.start();
    await clock.advance(5 * 60 * SEC);
    expect(outbox.get(second.outbox_id)).toMatchObject({ state: "failed", reason: "uncertain delivery" });
    expect(sentTo()).toEqual(["t3"]);
    expect(broadcasts.progress(r.id)).toEqual({ total: 3, sent: 2, skipped: 0, failed: 1, cancelled: 0 });
    expect(broadcasts.state(r.id)).toBe("done");
  });

  it("a slow poll moves a chain along even if a finish was never announced", async () => {
    const ids = groups(2);
    startAll();
    const r = create(ids);
    await clock.advance(5 * SEC);
    const first = db.prepare("SELECT outbox_id FROM broadcast_items WHERE broadcast_id = ? AND position = 0").get(r.id) as { outbox_id: string };
    broadcasts.stop();
    // Finish the open item behind the broadcast's back, then start it again with no recovery notification.
    db.prepare("UPDATE outbox SET state = 'cancelled' WHERE id = ?").run(first.outbox_id);
    broadcasts.start();
    await clock.advance(5 * 60 * SEC);
    expect(broadcasts.state(r.id)).toBe("done");
  });

  it("retries a failed thread once, after all the others", async () => {
    const ids = groups(3);
    startAll();
    const r = create(ids);
    await clock.advance(10 * SEC);
    expect(sentTo()).toEqual(["t1"]);
    const second = db.prepare("SELECT outbox_id FROM broadcast_items WHERE broadcast_id = ? AND position = 1").get(r.id) as { outbox_id: string };
    outbox.update(second.outbox_id, { state: "failed", reason: "send failed" });
    await clock.advance(5 * 60 * SEC);
    expect(sentTo()).toEqual(["t1", "t3", "t2"]);
    expect(broadcasts.progress(r.id)).toEqual({ total: 3, sent: 3, skipped: 0, failed: 0, cancelled: 0 });
    expect(broadcasts.state(r.id)).toBe("done");
  });

  it("never retries an uncertain delivery, and never retries twice", async () => {
    const ids = groups(2);
    startAll();
    const r = create(ids);
    await clock.advance(10 * SEC);
    const second = db.prepare("SELECT outbox_id FROM broadcast_items WHERE broadcast_id = ? AND position = 1").get(r.id) as { outbox_id: string | null };
    expect(second.outbox_id).toBeTruthy();
    outbox.update(second.outbox_id!, { state: "failed", reason: "uncertain delivery" });
    await clock.advance(5 * 60 * SEC);
    expect(sentTo()).toEqual(["t1"]);
    expect(broadcasts.progress(r.id)).toEqual({ total: 2, sent: 1, skipped: 0, failed: 1, cancelled: 0 });
    expect(broadcasts.state(r.id)).toBe("done");
  });

  it("goes on when a thread is skipped", async () => {
    const ids = groups(3);
    directory.setGroupActive("t2", false);
    startAll();
    const r = create(ids);
    await clock.advance(5 * 60 * SEC);
    expect(sentTo()).toEqual(["t1", "t3"]);
    expect(broadcasts.progress(r.id)).toEqual({ total: 3, sent: 2, skipped: 1, failed: 0, cancelled: 0 });
  });

  it("warns when it cannot finish before 21:30", () => {
    const ids = groups(10);
    build(vn(21, 25));
    expect(create(ids).finishesBefore2130).toBe(false);
    expect(create(ids.slice(0, 2)).finishesBefore2130).toBe(true);
    build(vn(22, 0));
    expect(create(ids.slice(0, 2)).finishesBefore2130).toBe(false);
    build(vn(10, 0));
    expect(create(ids).finishesBefore2130).toBe(true);
  });
});

describe("shadow and off modes", () => {
  const msg = (threadId: string, text = "chào"): OutgoingMessage => ({ threadId, threadKind: "group", text });
  const o = (key: string, feature: string) => ({ priority: 1 as const, idempotencyKey: key, feature, correlationId: "c" });

  it("a shadow feature leaves drafts and sends nothing; a real run with the same key still posts once", async () => {
    groups(2, "C1");
    modes.hw = "shadow";
    dispatcher.start();
    const shadow = outbox.enqueue(msg("t1"), o("hw:mon", "hw"));
    outbox.enqueue(msg("t2"), o("hw:tue", "hw"));
    await clock.advance(60 * SEC);
    expect(channel.sent).toHaveLength(0);
    expect(outbox.get(shadow.id)?.state).toBe("draft");
    expect(drafts.list({ feature: "hw" })).toHaveLength(2);
    expect(drafts.list({ feature: "other" })).toHaveLength(0);
    expect(drafts.list({ since: new Date(clock.now().getTime() + 1000) })).toHaveLength(0);
    expect(drafts.summaryForDay(clock.now())).toEqual({ byFeature: { hw: 2 }, byClass: { C1: 2 } });
    expect(drafts.summaryForDay(vn(10, 0, 17))).toEqual({ byFeature: {}, byClass: {} });

    modes.hw = "auto";
    const real = outbox.enqueue(msg("t1"), o("hw:mon", "hw"));
    expect(real).toMatchObject({ duplicate: false, dropped: false });
    expect(real.id).not.toBe(shadow.id);
    await clock.advance(60 * SEC);
    expect(sentTo()).toEqual(["t1"]);
    expect(outbox.enqueue(msg("t1"), o("hw:mon", "hw")).duplicate).toBe(true);
  });

  it("counts a draft with an unknown group under class ?", () => {
    modes.hw = "shadow";
    outbox.enqueue(msg("nowhere"), o("k", "hw"));
    expect(drafts.summaryForDay(clock.now()).byClass).toEqual({ "?": 1 });
  });

  it("an off feature stores nothing", () => {
    modes.hw = "off";
    expect(outbox.enqueue(msg("t1"), o("k", "hw"))).toEqual({ id: "", duplicate: false, dropped: true });
    expect(db.prepare("SELECT COUNT(*) AS n FROM outbox").get()).toEqual({ n: 0 });
  });

  it("confirm mode queues like auto", async () => {
    groups(1);
    modes.hw = "confirm";
    dispatcher.start();
    outbox.enqueue(msg("t1"), o("k", "hw"));
    await clock.advance(60 * SEC);
    expect(sentTo()).toEqual(["t1"]);
  });

  it("a broadcast from a shadow feature makes drafts for every thread and finishes", async () => {
    const ids = groups(3);
    modes.bc = "shadow";
    startAll();
    const r = create(ids, "bc");
    await clock.advance(60 * SEC);
    expect(channel.sent).toHaveLength(0);
    expect(drafts.list({ feature: "bc" })).toHaveLength(3);
    expect(broadcasts.progress(r.id)).toMatchObject({ total: 3, skipped: 3 });
    expect(broadcasts.state(r.id)).toBe("done");
  });
});

describe("test mode allow-list", () => {
  it("testModeAllowList is undefined outside test mode and includes the test group inside it", () => {
    expect(testModeAllowList({ testMode: false, testAllowList: ["a"] })).toBeUndefined();
    expect([...testModeAllowList({ testMode: true, testAllowList: ["a"], testGroupId: "z" })!].sort()).toEqual(["a", "z"]);
    expect([...testModeAllowList({ testMode: true, testAllowList: [] })!]).toEqual([]);
  });

  it("skips a thread that is not allowed, even when its row was inserted directly as queued", async () => {
    groups(2);
    allowed = testModeAllowList({ testMode: true, testAllowList: ["t1"] });
    const stamp = clock.now().toISOString();
    db.prepare(
      `INSERT INTO outbox (id, thread_id, thread_kind, message_json, priority, idempotency_key, part_group, feature, correlation_id, state, created_at, updated_at)
       VALUES ('x1', 't2', 'group', '{"threadId":"t2","threadKind":"group","text":"x"}', 1, 'direct', 'direct', 'f', 'c', 'queued', ?, ?)`,
    ).run(stamp, stamp);
    outbox.enqueue({ threadId: "t1", threadKind: "group", text: "ok" }, { priority: 1, idempotencyKey: "allowed", feature: "f", correlationId: "c" });
    dispatcher.start();
    await clock.advance(60 * SEC);
    expect(sentTo()).toEqual(["t1"]);
    expect(outbox.get("x1")).toMatchObject({ state: "skipped", reason: "thread not on the test allow-list" });
  });

  it("checks again right before sending: a thread removed from the list while waiting is skipped", async () => {
    groups(1);
    allowed = new Set(["t1"]);
    const r = outbox.enqueue({ threadId: "t1", threadKind: "group", text: "ok" }, { priority: 1, idempotencyKey: "k", feature: "f", correlationId: "c" });
    dispatcher.start();
    await clock.advance(100);
    allowed = new Set();
    await clock.advance(60 * SEC);
    expect(channel.sent).toHaveLength(0);
    expect(outbox.get(r.id)?.state).toBe("skipped");
  });
});

describe("a broadcast split into parts", () => {
  /** Two groups, a message long enough to go as two parts in each. */
  async function splitBroadcast(): Promise<{ id: string; partsOf: (pos: number) => { id: string; state: string }[] }> {
    settings.setOverride("outbox", "splitAtCharacters", 200, "test", "split");
    const ids = groups(2);
    startAll();
    const r = broadcasts.create({ threadIds: ids, message: { text: `${"Lịch học tuần này. ".repeat(6)}\n\n${"Phần hai của lịch. ".repeat(6)}` }, requestedBy: "u1", feature: "bc" });
    const partsOf = (pos: number) => db.prepare("SELECT o.id, o.state FROM outbox o WHERE o.part_group = ? ORDER BY o.part_index").all(`broadcast:${r.id}:${pos}:1`) as { id: string; state: string }[];
    return { id: r.id, partsOf };
  }

  it("counts a group as sent only when every part went out, and never sends a half-sent group again", async () => {
    const b = await splitBroadcast();
    for (let i = 0; i < 40 && channel.sent.length < 1; i++) await clock.advance(SEC);
    expect(sentTo()).toEqual(["t1"]);
    const parts = b.partsOf(0);
    expect(parts).toHaveLength(2);
    // The second part fails for good: the group got only half the message.
    outbox.update(parts[1]!.id, { state: "failed", reason: "send failed" });
    await clock.advance(10 * 60 * SEC);
    expect(sentTo().filter((t) => t === "t1")).toHaveLength(1);
    expect(broadcasts.progress(b.id)).toEqual({ total: 2, sent: 1, skipped: 0, failed: 1, cancelled: 0 });
    expect(broadcasts.state(b.id)).toBe("done");
  });

  it("does not release the next group while a later part of this one is still waiting", async () => {
    const b = await splitBroadcast();
    for (let i = 0; i < 40 && channel.sent.length < 1; i++) await clock.advance(SEC);
    expect(sentTo()).toEqual(["t1"]);
    expect(b.partsOf(0)[1]!.state).toBe("queued");
    expect(b.partsOf(1)).toEqual([]);
  });

  it("cancels every part still waiting", async () => {
    const b = await splitBroadcast();
    for (let i = 0; i < 40 && channel.sent.length < 1; i++) await clock.advance(SEC);
    broadcasts.cancel(b.id, "bql1");
    await clock.advance(10 * 60 * SEC);
    expect(sentTo()).toEqual(["t1"]);
    expect(b.partsOf(0).map((p) => p.state)).toEqual(["sent", "cancelled"]);
    expect(broadcasts.progress(b.id)).toMatchObject({ total: 2, sent: 0 });
  });
});
