import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  applyOutboxLimits, Archive, CommandBus, ConnectionLog, defineAction, ModeRegistry, ChannelSendError, coreMigrations, Directory, Dispatcher, EventBus, Limiter, migrate, openDatabase, Outbox, registerOutboxSettings,
  SMALL_OUTBOX_LIMITS, SettingsRegistry, UNPINNED, UNSEEN, vnDate, type CoreEvents, type Db, type EnqueueOptions, type GroupKind, type OutgoingMessage,
} from "@linglot/core";
import { FakeChannel } from "./fake-channel.js";
import { FakeClock } from "./fake-clock.js";

const MIN = 60_000;
const vn = (hh: number, mm: number, ss = 0, day = 18) => new Date(vnDate(2026, 12, day, hh, mm).getTime() + ss * 1000);

let dir: string;
let db: Db;
let clock: FakeClock;
let channel: FakeChannel;
let outbox: Outbox;
let directory: Directory;
let archive: Archive;
let dispatcher: Dispatcher;
let events: { name: string; data: unknown }[];
let allowed: ReadonlySet<string> | undefined;
let pins: { controlGroupId?: string; testGroupId?: string };

function build(start: Date): void {
  clock = new FakeClock(start);
  channel = new FakeChannel({ clock });
  const settings = new SettingsRegistry(db, { now: () => clock.now(), logger: { warn: () => {} } });
  registerOutboxSettings(settings);
  applyOutboxLimits(settings, SMALL_OUTBOX_LIMITS);
  directory = new Directory(db, clock);
  archive = new Archive(db, clock);
  const bus = new EventBus<CoreEvents>();
  events = [];
  for (const name of ["send.done", "send.skipped", "send.late", "alert.raised"] as const) {
    bus.on(name, (data) => void events.push({ name, data }));
  }
  outbox = new Outbox(db, { clock, settings });
  const limiter = new Limiter(db, { settings, lastIncomingAt: (t) => archive.lastIncomingAt(t) });
  dispatcher = new Dispatcher({
    outbox, limiter, channel, directory, archive, bus, settings, clock, random: () => 0.5,
    allowedThreads: () => allowed,
    pinned: () => pins,
    link: new ConnectionLog(db),
  });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "linglot-outbox-it-"));
  db = openDatabase(join(dir, "o.db"));
  allowed = undefined;
  pins = { controlGroupId: "g1", testGroupId: "g2" };
  migrate(db, coreMigrations(), { clock: { now: () => vn(10, 0) }, ownerOrder: ["core"] });
  build(vn(10, 0));
});
afterEach(async () => {
  await dispatcher.stop();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function group(id: string, kind: GroupKind, opts: { confirm?: boolean } = {}): void {
  directory.upsertGroup({ zaloId: id, name: `Nhóm ${id}`, memberCount: 3 });
  directory.classifyGroup(id, { kind, confidence: 0.9, evidence: { source: "rule", detail: "test", at: clock.now() } });
  if (opts.confirm) directory.confirmGroup(id, "tester");
}
const msg = (threadId: string, text = "xin chào"): OutgoingMessage => ({ threadId, threadKind: "group", text });
const o = (key: string, over: Partial<EnqueueOptions> = {}): EnqueueOptions => ({
  priority: 1, idempotencyKey: key, feature: "t", correlationId: "c", ...over,
});
const run = async (ms: number): Promise<void> => {
  dispatcher.start();
  await clock.advance(ms);
};
const sentTexts = (): (string | undefined)[] => channel.sent.map((m) => m.text);
const sendTimes = (): number[] =>
  events.filter((e) => e.name === "send.done").map((e) => (e.data as { sentRef: { at: Date } }).sentRef.at.getTime());

describe("outbox with the dispatcher", () => {
  it("sends a queued message, archives it and emits send.done", async () => {
    group("g1", "control");
    const r = outbox.enqueue(msg("g1"), o("k"));
    await run(10_000);
    expect(channel.sent).toHaveLength(1);
    expect(outbox.get(r.id)).toMatchObject({ state: "sent", sentRef: { msgId: "sent-1", cliMsgId: "cli-sent-1" } });
    expect(events.map((e) => e.name)).toEqual(["send.done"]);
    expect(archive.listThread("g1", vn(0, 0))[0]).toMatchObject({ direction: "out", text: "xin chào", outboxId: r.id });
  });

  it("what Zalo takes and shows to nobody is not sent and not tried again; who can open the group is told the first time", async () => {
    group("g-main", "main", { confirm: true });
    for (const [i, hidden] of [true, true, false, true].entries()) {
      channel.hides[hidden ? "add" : "delete"]("g-main");
      outbox.enqueue(msg("g-main"), o(`k${i}`, { cleared: "monday-table" }));
      await run(15 * MIN);
      expect(db.prepare("SELECT state, reason, sent_msg_id AS id FROM outbox WHERE idempotency_key = ?").get(`k${i}`)).toEqual(hidden ? { state: "skipped", reason: UNSEEN, id: null } : { state: "sent", reason: null, id: "sent-1" });
    }
    expect(events.map((e) => (e.name === "alert.raised" ? (e.data as { key: string }).key : e.name))).toEqual(["send.skipped", "send-unseen:g-main", "send.skipped", "send.done", "send.skipped", "send-unseen:g-main"]);
  });

  it("pins a note in place of the message; where a group does not let him, the message goes once, or nothing to people who have it, and that is no failure", async () => {
    for (const [i, kind] of (["pins", "not", "not", "not", "not", "has", "has", "has"] as const).entries()) {
      group(`p${i}`, "teachers", { confirm: true });
      if (kind !== "pins") channel.pinsNot.add(`p${i}`);
      const { text, ...rest } = msg(`p${i}`, `tin ${i}`);
      outbox.enqueue({ ...rest, ...(kind === "has" ? {} : { text: text as string }), pin: { text: `ghi chú {{me}} ${i}` } }, o(`k${i}`));
    }
    await run(60 * MIN);
    expect([channel.notes.map((n) => n.text), sentTexts()]).toEqual([["ghi chú em 0"], ["tin 1", "tin 2", "tin 3", "tin 4"]]);
    const rows = db.prepare("SELECT state, reason, sent_msg_id AS id, attempts FROM outbox ORDER BY seq").all() as { id: string | null }[];
    expect(rows[0]).toEqual({ state: "sent", reason: null, id: `note:${channel.notes[0]?.id}`, attempts: 0 });
    for (const r of rows.slice(1, 5)) expect(r).toEqual({ state: "sent", reason: UNPINNED, id: expect.stringMatching(/^sent-/u) as string, attempts: 0 });
    for (const r of rows.slice(5)) expect(r).toEqual({ state: "skipped", reason: UNPINNED, id: null, attempts: 0 });
    expect(events.map((e) => e.name)).toEqual([...Array<string>(5).fill("send.done"), ...Array<string>(3).fill("send.skipped")]);
    expect(dispatcher.sendHoldReason()).toBeUndefined();
  });

  it("writes no note a second time when nobody knows whether it is there", async () => {
    group("g1", "control");
    channel.failNextSend(new ChannelSendError("Zalo did not say whether the note is there", true));
    const r = outbox.enqueue({ ...msg("g1"), pin: {} }, o("k"));
    await run(60 * MIN);
    expect([outbox.get(r.id)?.state, outbox.get(r.id)?.reason, channel.notes, channel.sent]).toEqual(["failed", "uncertain delivery", [], []]);
    // Surely not there: once more, a minute later.
    channel.failNextSend(new ChannelSendError("Zalo did not answer, and the note is not there", false));
    outbox.enqueue({ ...msg("g1"), pin: {} }, o("k2"));
    await clock.advance(2 * MIN);
    expect([channel.notes.length, channel.sent]).toEqual([1, []]);
  });

  it("waits 2 to 8 seconds (jitter) before a send", async () => {
    group("g1", "control");
    outbox.enqueue(msg("g1"), o("k", { priority: 2 }));
    await run(4_000);
    expect(channel.sent).toHaveLength(0);
    await clock.advance(2_000);
    expect(channel.sent).toHaveLength(1);
    expect(sendTimes()[0]).toBe(vn(10, 0, 5).getTime());
  });

  it("sends at most 6 messages to 10 different threads in any minute, and all of them in the end", async () => {
    for (let i = 0; i < 10; i++) {
      group(`g${i}`, "control");
      outbox.enqueue(msg(`g${i}`), o(`k${i}`));
    }
    await run(60_000);
    expect(channel.sent.length).toBeLessThanOrEqual(6);
    expect(channel.sent.length).toBeGreaterThan(0);
    await clock.advance(5 * MIN);
    expect(channel.sent).toHaveLength(10);
    const times = sendTimes();
    for (const t of times) expect(times.filter((x) => x >= t && x < t + MIN).length).toBeLessThanOrEqual(6);
  });

  it("never holds a conversation: replies in an internal thread wait about a second each, whatever the thread limits", async () => {
    group("g1", "control");
    group("fam", "main", { confirm: true });
    for (let i = 0; i < 4; i++) outbox.enqueue(msg("g1", `m${i}`), o(`k${i}`));
    for (let i = 0; i < 2; i++) outbox.enqueue(msg("fam", `f${i}`), o(`f${i}`));
    await run(15_000);
    expect(sentTexts().filter((x) => x?.startsWith("m"))).toHaveLength(4);
    expect(sentTexts().filter((x) => x?.startsWith("f")).length).toBeLessThan(2); // a family thread keeps its spacing
  });

  it("spaces 4 items to one thread: 20 s apart, and the 4th waits for the 10-minute window", async () => {
    group("g1", "control");
    for (let i = 0; i < 4; i++) outbox.enqueue(msg("g1", `m${i}`), o(`k${i}`, { priority: 2 }));
    await run(9 * MIN);
    const t = sendTimes();
    expect(t).toHaveLength(3);
    expect(t[1]! - t[0]!).toBeGreaterThanOrEqual(20_000);
    expect(t[2]! - t[1]!).toBeGreaterThanOrEqual(20_000);
    await clock.advance(2 * MIN);
    const all = sendTimes();
    expect(all).toHaveLength(4);
    expect(all[3]! - all[0]!).toBeGreaterThanOrEqual(10 * MIN);
  });

  it("holds a family message at 22:00 until 07:00, and sends it at once when the family wrote at 21:55", async () => {
    build(vn(22, 0));
    group("fam", "main");
    group("fam2", "main");
    outbox.enqueue(msg("fam"), o("a"));
    archive.record(
      {
        kind: "message", msgId: "in1", ref: { msgId: "in1", cliMsgId: "c", threadId: "fam2", threadKind: "group" }, threadId: "fam2",
        threadKind: "group", senderId: "u", senderName: "Phụ huynh thử", text: "cô ơi", mentions: [], attachments: [], at: vn(21, 55),
      },
      { storeText: false },
    );
    outbox.enqueue(msg("fam2"), o("b"));
    await run(MIN);
    expect(channel.sent.map((m) => m.threadId)).toEqual(["fam2"]);
    await clock.advance(8 * 60 * MIN);
    expect(channel.sent).toHaveLength(1);
    await clock.set(vn(6, 59, 0, 19));
    await clock.advance(30_000);
    expect(channel.sent).toHaveLength(1);
    await clock.advance(MIN + 10_000);
    expect(channel.sent.map((m) => m.threadId)).toEqual(["fam2", "fam"]);
    expect(sendTimes()[1]).toBeGreaterThanOrEqual(vn(7, 0, 0, 19).getTime());
  });

  it("sends a priority 0 item before a priority 3 item queued earlier", async () => {
    group("g1", "control");
    group("g2", "control");
    outbox.enqueue(msg("g1", "digest"), o("d", { priority: 3 }));
    outbox.enqueue(msg("g2", "deadline"), o("u", { priority: 0 }));
    await run(MIN);
    expect(sentTexts()).toEqual(["deadline", "digest"]);
  });

  it("retries after 1, 5 and 15 minutes, then fails and raises an alert", async () => {
    group("g1", "control");
    const r = outbox.enqueue(msg("g1"), o("k", { feature: "hw" }));
    channel.failNextSend(new ChannelSendError("net", false));
    await run(10_000);
    expect(outbox.get(r.id)).toMatchObject({ state: "queued", attempts: 1 });
    channel.failNextSend(new ChannelSendError("net", false));
    await clock.advance(MIN - 1000);
    expect(channel.sent).toHaveLength(0);
    await clock.advance(10_000);
    expect(outbox.get(r.id)).toMatchObject({ state: "queued", attempts: 2 });
    channel.failNextSend(new ChannelSendError("net", false));
    await clock.advance(5 * MIN + 10_000);
    expect(outbox.get(r.id)).toMatchObject({ state: "queued", attempts: 3 });
    expect(events.some((e) => e.name === "alert.raised" && (e.data as { key: string }).key.startsWith("send-failed"))).toBe(false);
    channel.failNextSend(new ChannelSendError("net", false));
    await clock.advance(15 * MIN + 10_000);
    expect(outbox.get(r.id)).toMatchObject({ state: "failed", attempts: 4 });
    const alert = events.find((e) => e.name === "alert.raised" && (e.data as { key: string }).key.startsWith("send-failed"))?.data as { level: string; key: string };
    expect(alert).toMatchObject({ level: "warn", key: "send-failed:g1" });
    expect(channel.sent).toHaveLength(0);
  });

  it("succeeds on a retry after a failure", async () => {
    group("g1", "control");
    const r = outbox.enqueue(msg("g1"), o("k"));
    channel.failNextSend(new ChannelSendError("net", false));
    await run(10_000);
    await clock.advance(MIN + 10_000);
    expect(outbox.get(r.id)?.state).toBe("sent");
    expect(channel.sent).toHaveLength(1);
  });

  describe("skipping", () => {
    it("skips a message to a group that became inactive", async () => {
      group("g1", "control");
      const r = outbox.enqueue(msg("g1"), o("k"));
      directory.setGroupActive("g1", false);
      await run(10_000);
      expect(outbox.get(r.id)).toMatchObject({ state: "skipped", reason: "group inactive" });
      expect(channel.sent).toHaveLength(0);
      expect(events).toEqual([{ name: "send.skipped", data: { outboxId: r.id, reason: "group inactive" } }]);
    });

    it("skips a group the directory does not know", async () => {
      const r = outbox.enqueue(msg("nowhere"), o("k"));
      await run(10_000);
      expect(outbox.get(r.id)).toMatchObject({ state: "skipped", reason: "group unknown" });
    });

    it("skips a private group no person has confirmed, and sends once it is confirmed", async () => {
      group("p1", "private");
      const a = outbox.enqueue(msg("p1"), o("k"));
      await run(10_000);
      expect(outbox.get(a.id)).toMatchObject({ state: "skipped", reason: "group not confirmed" });
      group("p2", "private", { confirm: true });
      outbox.enqueue(msg("p2"), o("k2"));
      await clock.advance(10_000);
      expect(channel.sent.map((m) => m.threadId)).toEqual(["p2"]);
    });

    it("skips threads that are not on the test allow-list", async () => {
      group("g1", "control");
      group("g2", "test");
      allowed = new Set(["g2"]);
      const a = outbox.enqueue(msg("g1"), o("k1"));
      outbox.enqueue(msg("g2"), o("k2"));
      await run(10_000);
      expect(outbox.get(a.id)).toMatchObject({ state: "skipped", reason: "thread not on the test allow-list" });
      expect(channel.sent.map((m) => m.threadId)).toEqual(["g2"]);
    });
  });

  describe("clock-sanity hold", () => {
    it("holds family sends while the hold is on, keeps control sends going, and releases the family ones after", async () => {
      group("g1", "control");
      group("m1", "main");
      dispatcher.holdFamily("đồng hồ máy lệch 5 phút");
      const fam = outbox.enqueue(msg("m1", "gia đình"), o("k1"));
      outbox.enqueue(msg("g1", "điều hành"), o("k2"));
      await run(60_000);
      expect(sentTexts()).toEqual(["điều hành"]);
      expect(outbox.get(fam.id)).toMatchObject({ state: "queued", reason: "clock check hold: đồng hồ máy lệch 5 phút" });
      dispatcher.holdFamily(null);
      await clock.advance(10_000);
      expect(sentTexts()).toEqual(["điều hành", "gia đình"]);
    });
  });

  describe("split messages", () => {
    it("sends the parts in order", async () => {
      group("g1", "control");
      const line = (c: string) => c.repeat(1000);
      outbox.enqueue(msg("g1", [line("a"), line("b"), line("c")].join("\n")), o("k"));
      await run(3 * MIN);
      expect(sentTexts()).toEqual([line("a"), line("b"), line("c")]);
    });

    it("skips later parts when an earlier part was cancelled", async () => {
      group("g1", "control");
      const r = outbox.enqueue(msg("g1", ["a".repeat(1000), "b".repeat(1000)].join("\n")), o("k"));
      outbox.cancel(r.id, "changed my mind");
      await run(MIN);
      expect(channel.sent).toHaveLength(0);
      expect(outbox.pending()).toHaveLength(0);
      expect(db.prepare("SELECT state, reason FROM outbox WHERE part_index = 1").get()).toEqual({ state: "skipped", reason: "an earlier part was not sent" });
    });
  });

  describe("late items", () => {
    it("emits send.late once when a deadline passes while the item is blocked, and drops what a family would read late", async () => {
      build(vn(22, 0));
      group("fam", "main");
      const r = outbox.enqueue(msg("fam"), o("k", { priority: 0, deadline: vn(22, 30) }));
      await run(20 * MIN);
      expect(events.filter((e) => e.name === "send.late")).toHaveLength(0);
      await clock.advance(20 * MIN);
      await clock.advance(20 * MIN);
      const late = events.filter((e) => e.name === "send.late");
      expect(late).toEqual([{ name: "send.late", data: { outboxId: r.id, reason: "quiet hours" } }]);
      expect(outbox.get(r.id)).toMatchObject({ state: "skipped", reason: "past its deadline" });
    });
  });

  describe("restart", () => {
    it("marks a row left sending without a SentRef as uncertain, alerts, and never sends it again", async () => {
      group("g1", "control");
      const r = outbox.enqueue(msg("g1"), o("k"));
      outbox.update(r.id, { state: "sending" });
      await run(10_000);
      expect(outbox.get(r.id)).toMatchObject({ state: "failed", reason: "uncertain delivery" });
      expect(channel.sent).toHaveLength(0);
      expect(events.some((e) => e.name === "alert.raised" && (e.data as { key: string }).key === "send-interrupted")).toBe(true);
    });

    it("does not send again a row whose SentRef was recorded", async () => {
      group("g1", "control");
      const r = outbox.enqueue(msg("g1"), o("k"));
      outbox.update(r.id, { state: "sending" });
      db.prepare("UPDATE outbox SET sent_msg_id = 'x', sent_at = ? WHERE id = ?").run(clock.now().toISOString(), r.id);
      await run(10_000);
      expect(outbox.get(r.id)?.state).toBe("sent");
      expect(channel.sent).toHaveLength(0);
    });
  });

  describe("audience from the directory", () => {
    it("stores the text of messages to staff and control, but not to families", async () => {
      pins = { controlGroupId: "ctl" };
      group("ctl", "control");
      group("fam", "main");
      outbox.enqueue(msg("ctl", "cho nhân viên"), o("a"));
      outbox.enqueue(msg("fam", "cho phụ huynh"), o("b"));
      await run(MIN);
      expect(channel.sent).toHaveLength(2);
      expect(archive.listThread("ctl", vn(0, 0))[0]?.text).toBe("cho nhân viên");
      const fam = archive.listThread("fam", vn(0, 0))[0];
      expect(fam).toMatchObject({ direction: "out", text: null });
    });

    it("treats a direct message to a person with a role as staff, otherwise as family", async () => {
      directory.grantRole("boss", "bql");
      outbox.enqueue({ threadId: "boss", threadKind: "user", text: "chào sếp" }, o("a"));
      outbox.enqueue({ threadId: "stranger", threadKind: "user", text: "chào bạn" }, o("b"));
      await run(MIN);
      expect(archive.listThread("boss", vn(0, 0))[0]?.text).toBe("chào sếp");
      expect(archive.listThread("stranger", vn(0, 0))[0]?.text).toBeNull();
    });

    it("applies quiet hours to a family direct message but not to a staff one", async () => {
      build(vn(22, 0));
      directory.grantRole("boss", "bql");
      outbox.enqueue({ threadId: "boss", threadKind: "user", text: "a" }, o("a"));
      outbox.enqueue({ threadId: "stranger", threadKind: "user", text: "b" }, o("b"));
      await run(MIN);
      expect(channel.sent.map((m) => m.threadId)).toEqual(["boss"]);
    });
  });

  describe("reactions and returns", () => {
    const ref = { msgId: "m1", cliMsgId: "c1", threadId: "g1", threadKind: "group" as const };
    it("sends a reaction through channel.react and not through send", async () => {
      group("g1", "control");
      outbox.enqueue({ threadId: "g1", threadKind: "group" }, o("r", { purpose: "reaction", reaction: { ref, emoji: "👍" } }));
      await run(10_000);
      expect(channel.reactions).toEqual([{ ref, emoji: "👍" }]);
      expect(channel.sent).toHaveLength(0);
      expect(archive.listThread("g1", vn(0, 0))).toHaveLength(0);
    });

    it("does not hold reactions to the per-thread message spacing", async () => {
      group("g1", "control");
      outbox.enqueue(msg("g1"), o("a"));
      outbox.enqueue({ threadId: "g1", threadKind: "group" }, o("r", { purpose: "reaction", reaction: { ref, emoji: "❤" } }));
      await run(30_000);
      expect(channel.sent).toHaveLength(1);
      expect(channel.reactions).toHaveLength(1);
    });

    it("counts a return in the thread spacing", async () => {
      group("g1", "control");
      outbox.enqueue(msg("g1", "bài trả"), o("a", { purpose: "return" }));
      outbox.enqueue(msg("g1", "tin sau"), o("b", { priority: 2 }));
      await run(10_000);
      expect(channel.sent).toHaveLength(1);
      await clock.advance(30_000);
      expect(channel.sent).toHaveLength(2);
    });
  });

  it("stop() leaves an item that was waiting out its jitter in the queue", async () => {
    group("g1", "control");
    const r = outbox.enqueue(msg("g1"), o("k", { priority: 2 }));
    await run(2_000);
    await dispatcher.stop();
    expect(outbox.get(r.id)?.state).toBe("queued");
    expect(channel.sent).toHaveLength(0);
  });

  it("wakes up when something is queued while idle", async () => {
    group("g1", "control");
    dispatcher.start();
    await clock.advance(5_000);
    outbox.enqueue(msg("g1"), o("k"));
    await clock.advance(8_000);
    expect(channel.sent).toHaveLength(1);
  });
});

const alertKeys = (): string[] => events.filter((e) => e.name === "alert.raised").map((e) => (e.data as { key: string }).key);

describe("outbox safety rules", () => {
  it("treats a parent's direct message as family: held in quiet hours, text not stored", async () => {
    build(vn(22, 0));
    directory.registerRoles(["ph", "gv"]);
    directory.grantRole("parent", "ph");
    directory.grantRole("teacher", "gv");
    outbox.enqueue({ threadId: "parent", threadKind: "user", text: "chào phụ huynh" }, o("a"));
    outbox.enqueue({ threadId: "teacher", threadKind: "user", text: "chào cô" }, o("b"));
    await run(MIN);
    expect(channel.sent.map((m) => m.threadId)).toEqual(["teacher"]);
    await clock.set(vn(6, 59, 0, 19));
    await clock.advance(2 * MIN);
    expect(channel.sent.map((m) => m.threadId)).toEqual(["teacher", "parent"]);
    expect(archive.listThread("parent", vn(0, 0, 0, 17))[0]?.text).toBeNull();
    expect(archive.listThread("teacher", vn(0, 0, 0, 17))[0]?.text).toBe("chào cô");
  });

  it("does not let an unconfirmed staff group bypass quiet hours", async () => {
    build(vn(22, 0));
    group("st1", "staff");
    group("st2", "staff", { confirm: true });
    outbox.enqueue(msg("st1"), o("a"));
    outbox.enqueue(msg("st2"), o("b"));
    await run(MIN);
    expect(channel.sent.map((m) => m.threadId)).toEqual(["st2"]);
  });

  it("lets only a reply (priority 1) answer a message from the last 10 minutes; a broadcast waits for 07:00", async () => {
    build(vn(22, 6));
    group("fam", "main");
    group("fam2", "main");
    const incoming = (threadId: string, id: string) => archive.record(
      { kind: "message", msgId: id, ref: { msgId: id, cliMsgId: "c", threadId, threadKind: "group" }, threadId, threadKind: "group",
        senderId: "u", senderName: "Phụ huynh thử", text: "x", mentions: [], attachments: [], at: vn(22, 5) },
      { storeText: false },
    );
    incoming("fam", "i1");
    incoming("fam2", "i2");
    outbox.enqueue(msg("fam", "trả lời"), o("a", { priority: 1 }));
    outbox.enqueue(msg("fam2", "thông báo"), o("b", { priority: 3 }));
    await run(MIN);
    expect(sentTexts()).toEqual(["trả lời"]);
    await clock.set(vn(6, 59, 0, 19));
    await clock.advance(2 * MIN);
    expect(sentTexts()).toEqual(["trả lời", "thông báo"]);
  });

  it("counts a failed attempt in the limiter log", async () => {
    group("g1", "control");
    outbox.enqueue(msg("g1"), o("k"));
    channel.failNextSend(new ChannelSendError("net", false));
    await run(10_000);
    expect(db.prepare("SELECT COUNT(*) AS n FROM outbox_sends WHERE thread_id = 'g1'").get()).toEqual({ n: 1 });
  });

  it("pauses all sending for 2 minutes after 3 failed attempts in a row, and raises one alert", async () => {
    for (const g of ["a", "b", "c", "d"]) group(g, "control");
    let calls = 0;
    channel.send = () => {
      calls++;
      return Promise.reject(new ChannelSendError("net", false));
    };
    for (const g of ["a", "b", "c", "d"]) outbox.enqueue(msg(g), o("k" + g));
    await run(100_000);
    expect(calls).toBe(3);
    expect(alertKeys().filter((k) => k === "send-failures")).toHaveLength(1);
    await clock.advance(60_000);
    expect(calls).toBeGreaterThan(3);
  });

  it("Zalo refusing the account (three refusals in a row, in three different groups): every send held, one critical alert, no retry", async () => {
    for (const g of ["a", "b", "c", "d"]) group(g, "control");
    group("g1", "control");
    const tried: string[] = [];
    channel.send = (m) => {
      tried.push(m.threadId);
      return Promise.reject(new ChannelSendError("Zalo refused (code 221)", false, { refused: true }));
    };
    for (const g of ["a", "b", "c", "d"]) outbox.enqueue(msg(g), o("k" + g));
    await run(100_000);
    expect(tried).toEqual(["a", "b", "c"]);
    const critical = (): unknown[] => events.filter((e) => e.name === "alert.raised" && (e.data as { level: string }).level === "critical").map((e) => e.data);
    expect(critical().map((e) => (e as { key: string }).key)).toEqual(["zalo.account-refused"]);
    const detail = (critical()[0] as { detailVi: string; detailEn: string });
    expect(detail.detailVi).toContain("tiếp tục gửi");
    expect(detail.detailEn).toContain("resume sending");
    expect(dispatcher.sendHoldReason()?.en).toContain("Zalo");
    // Held: the queue is never retried. Only one probe to the control group after 30 minutes, then again with backoff.
    await clock.advance(27 * MIN);
    expect(tried).toEqual(["a", "b", "c"]);
    await clock.advance(4 * MIN);
    expect(tried).toEqual(["a", "b", "c", "g1"]);
    await clock.advance(57 * MIN);
    expect(tried).toEqual(["a", "b", "c", "g1"]);
    await clock.advance(4 * MIN);
    expect(tried).toEqual(["a", "b", "c", "g1", "g1"]);
    expect(critical()).toHaveLength(1); // a refused probe does not repeat the critical alert
    expect(dispatcher.sendHoldReason()).toBeDefined();
  });

  it("lifts the account hold when the probe to the control group goes through, with an info alert, and sends the queue again", async () => {
    for (const g of ["a", "b", "c", "d"]) group(g, "control");
    group("g1", "control");
    let refusing = true;
    const sent: string[] = [];
    channel.send = (m) => {
      if (refusing) return Promise.reject(new ChannelSendError("Zalo refused (code 221)", false, { refused: true }));
      sent.push(m.threadId);
      return Promise.resolve({ msgId: "x" + sent.length, cliMsgId: "y", at: clock.now() });
    };
    for (const g of ["a", "b", "c", "d"]) outbox.enqueue(msg(g), o("k" + g));
    await run(100_000);
    expect(dispatcher.sendHoldReason()).toBeDefined();
    refusing = false;
    await clock.advance(31 * MIN);
    expect(sent[0]).toBe("g1");
    expect(dispatcher.sendHoldReason()).toBeUndefined();
    const info = events.filter((e) => e.name === "alert.raised" && (e.data as { level: string }).level === "info").map((e) => (e.data as { key: string }).key);
    expect(info).toContain("zalo.account-resumed");
    await clock.advance(30 * MIN);
    expect(sent).toEqual(expect.arrayContaining(["a", "b", "c", "d"]));
  });

  it("two chats refusing for their own reasons, then a control-room send, do not hold the account", async () => {
    for (const g of ["a", "b", "g1"]) group(g, "control");
    const sent: string[] = [];
    channel.send = (m) => {
      if (m.threadId === "a" || m.threadId === "b") return Promise.reject(new ChannelSendError("refused", false, { refused: true }));
      sent.push(m.threadId);
      return Promise.resolve({ msgId: "x", cliMsgId: "y", at: clock.now() });
    };
    outbox.enqueue(msg("a"), o("ka"));
    outbox.enqueue(msg("b"), o("kb"));
    await run(3 * MIN); // a, b, then a's retry: three refusals in a row from two chats
    expect(dispatcher.sendHoldReason()).toBeUndefined();
    outbox.enqueue(msg("g1"), o("kg"));
    await clock.advance(MIN);
    expect(sent).toEqual(["g1"]);
    expect(alertKeys()).not.toContain("zalo.account-refused");
  });

  it("liftSendHold (“tiếp tục gửi” after its approval) clears the account hold at once", async () => {
    for (const g of ["a", "b", "c", "d"]) group(g, "control");
    let refusing = true;
    const sent: string[] = [];
    channel.send = (m) => {
      if (refusing) return Promise.reject(new ChannelSendError("Zalo refused (code 221)", false, { refused: true }));
      sent.push(m.threadId);
      return Promise.resolve({ msgId: "x" + sent.length, cliMsgId: "y", at: clock.now() });
    };
    for (const g of ["a", "b", "c", "d"]) outbox.enqueue(msg(g), o("k" + g));
    await run(100_000);
    expect(dispatcher.sendHoldReason()).toBeDefined();
    refusing = false;
    expect(dispatcher.liftSendHold()).toBe(true);
    expect(dispatcher.sendHoldReason()).toBeUndefined();
    await clock.advance(20 * MIN);
    expect(sent).toEqual(expect.arrayContaining(["a", "b", "c", "d"]));
    expect(dispatcher.liftSendHold()).toBe(false);
  });

  it("one group refusing a message (the same group each time) is not an account refusal", async () => {
    for (const g of ["a", "b"]) group(g, "control");
    channel.send = (m) => (m.threadId === "a" ? Promise.reject(new ChannelSendError("refused", false, { refused: true })) : Promise.resolve({ msgId: "x", cliMsgId: "y", at: clock.now() }));
    outbox.enqueue(msg("a"), o("ka"));
    await run(30 * MIN);
    expect(dispatcher.sendHoldReason()).toBeUndefined();
    outbox.enqueue(msg("b"), o("kb"));
    await clock.advance(MIN);
    expect(alertKeys()).not.toContain("zalo.account-refused");
  });

  it("never retries an unknown error or one that may have been delivered", async () => {
    group("g1", "control");
    group("g2", "control");
    const a = outbox.enqueue(msg("g1"), o("a", { priority: 2 }));
    const b = outbox.enqueue(msg("g2"), o("b", { priority: 2 }));
    channel.failNextSend(new Error("something odd"));
    await run(10_000);
    channel.failNextSend(new ChannelSendError("timeout after request", true));
    await clock.advance(10_000);
    expect(outbox.get(a.id)).toMatchObject({ state: "failed", reason: "uncertain delivery" });
    expect(outbox.get(b.id)).toMatchObject({ state: "failed", reason: "uncertain delivery" });
    await clock.advance(30 * MIN);
    expect(channel.sent).toHaveLength(0);
    expect(alertKeys()).toContain("send-failed:g1");
  });

  it("keeps a delivered message out of the queue when the result cannot be written, then writes it later", async () => {
    group("g1", "control");
    const r = outbox.enqueue(msg("g1"), o("k"));
    const spy = vi.spyOn(outbox, "markSent").mockImplementation(() => {
      throw new Error("SQLITE_BUSY");
    });
    await run(10_000);
    expect(channel.sent).toHaveLength(1);
    expect(outbox.get(r.id)?.state).toBe("sent_unrecorded");
    expect(alertKeys()).toContain("send-unrecorded");
    expect(outbox.pending()).toHaveLength(0);
    await clock.advance(MIN);
    expect(channel.sent).toHaveLength(1);
    spy.mockRestore();
    await clock.advance(MIN);
    expect(outbox.get(r.id)).toMatchObject({ state: "sent", sentRef: { msgId: "sent-1" } });
    expect(channel.sent).toHaveLength(1);
  });

  it("keeps running and still pauses after repeated failures when the database refuses the failure writes", async () => {
    for (const g of ["a", "b", "c", "d"]) group(g, "control");
    let calls = 0;
    channel.send = () => {
      calls++;
      return Promise.reject(new ChannelSendError("net", false));
    };
    const real = outbox.update.bind(outbox);
    vi.spyOn(outbox, "update").mockImplementation((id, fields) => {
      if (fields.state === "queued" || fields.state === "failed") throw new Error("SQLITE_BUSY");
      real(id, fields);
    });
    for (const g of ["a", "b", "c", "d"]) outbox.enqueue(msg(g), o("k" + g));
    await run(100_000);
    expect(calls).toBe(3);
    expect(alertKeys()).toContain("send-failures");
  });

  it("stores a reaction without a message id", async () => {
    group("g1", "control");
    const ref = { msgId: "m1", cliMsgId: "c1", threadId: "g1", threadKind: "group" as const };
    const r = outbox.enqueue({ threadId: "g1", threadKind: "group" }, o("r", { purpose: "reaction", reaction: { ref, emoji: "👍" } }));
    await run(10_000);
    expect(outbox.get(r.id)).toMatchObject({ state: "sent" });
    expect(outbox.get(r.id)?.sentRef).toBeUndefined();
  });
});

describe("shadow commands and the real outbox", () => {
  it("stores drafts and dispatches nothing, even though the outbox was built without modeOf", async () => {
    group("g1", "control");
    const modes = new ModeRegistry(db, { clock, directory });
    modes.declare("t", { defaultMode: "shadow" });
    const commands = new CommandBus({
      db, clock, directory, modes, outbox, events: new EventBus<CoreEvents>(),
      log: { info: () => {}, warn: () => {}, error: () => {} },
    });
    commands.register(defineAction({
      id: "t/say", feature: "t", args: z.object({ text: z.string() }), permission: ["scheduler"],
      idempotencyKey: (a) => a.text,
      run: (ctx, a) => { ctx.send(msg("g1", a.text)); return Promise.resolve({}); },
    }));
    const out = await commands.run({ action: "t/say", args: { text: "hello" }, requester: { kind: "scheduler" }, reason: "test" });
    expect(out.status).toBe("done");
    expect(outbox.pending()).toHaveLength(0);
    await run(60_000);
    expect(channel.sent).toHaveLength(0);
    const draft = db.prepare("SELECT state FROM outbox WHERE feature = 't'").all();
    expect(draft).toEqual([{ state: "draft" }]);
  });
});

describe("outbox while the channel is disconnected", () => {
  const alerts = () => events.filter((e) => e.name === "alert.raised");

  it("holds sends for a 2-hour disconnect: no attempt used, no alert, delivered once after the reconnect", async () => {
    group("g1", "control");
    channel.disconnect(1006);
    const r = outbox.enqueue(msg("g1", "trả lời"), o("k"));
    await run(2 * 60 * MIN);
    expect(channel.sent).toHaveLength(0);
    expect(outbox.get(r.id)).toMatchObject({ state: "queued", attempts: 0 });
    expect(alerts()).toEqual([]);
    channel.reconnect();
    await clock.advance(MIN);
    expect(sentTexts()).toEqual(["trả lời"]);
    expect(outbox.get(r.id)).toMatchObject({ state: "sent", attempts: 0 });
    await clock.advance(30 * MIN);
    expect(channel.sent).toHaveLength(1);
    expect(alerts()).toEqual([]);
  });

  it("puts back a send that failed because the channel dropped mid-send, without using an attempt; an uncertain one still fails", async () => {
    group("g1", "control");
    const spy = vi.spyOn(channel, "send");
    spy.mockImplementationOnce(() => {
      channel.disconnect(1006);
      return Promise.reject(new ChannelSendError("not connected", false));
    });
    const r = outbox.enqueue(msg("g1", "một"), o("k1"));
    await run(30 * MIN);
    expect(outbox.get(r.id)).toMatchObject({ state: "queued", attempts: 0, reason: "channel disconnected" });
    expect(alerts()).toEqual([]);
    channel.reconnect();
    await clock.advance(MIN);
    expect(outbox.get(r.id)?.state).toBe("sent");

    spy.mockImplementationOnce(() => {
      channel.disconnect(1006);
      return Promise.reject(new ChannelSendError("timeout after the request left", true));
    });
    const u = outbox.enqueue(msg("g1", "hai"), o("k2"));
    await clock.advance(MIN);
    expect(outbox.get(u.id)).toMatchObject({ state: "failed", reason: "uncertain delivery" });
    channel.reconnect();
    await clock.advance(10 * MIN);
    expect(sentTexts()).toEqual(["một"]);
  });

  it("on the way back keeps quiet hours: a family message held over a disconnect into the evening waits until 07:00", async () => {
    build(vn(20, 0));
    group("g3", "main");
    channel.disconnect(1006);
    const r = outbox.enqueue(msg("g3", "nhắc lịch"), o("k", { priority: 2 }));
    await run(2 * 60 * MIN);
    channel.reconnect();
    await clock.advance(MIN);
    expect(outbox.get(r.id)).toMatchObject({ state: "queued", reason: "quiet hours" });
    await clock.set(vn(7, 0, 0, 19));
    await clock.advance(MIN);
    expect(outbox.get(r.id)?.state).toBe("sent");
    expect(channel.sent).toHaveLength(1);
  });

  it("drops what went stale during a long disconnect: a reply after 2 hours and a digest of an earlier day; a broadcast item goes on", async () => {
    group("g1", "control");
    group("g3", "main");
    channel.disconnect(1006);
    const reply = outbox.enqueue(msg("g1", "trả lời"), o("reply", { priority: 1 }));
    const digest = outbox.enqueue(msg("g1", "Tin buổi sáng"), o("digest", { priority: 3 }));
    const item = outbox.enqueue(msg("g3", "tin đã duyệt"), o("broadcast:b:0:1", { priority: 3, correlationId: "broadcast:b" }));
    await run(60 * MIN);
    await clock.set(vn(9, 0, 0, 19));
    channel.reconnect();
    await clock.advance(5 * MIN);
    expect(outbox.get(reply.id)).toMatchObject({ state: "skipped", reason: "stale after disconnect" });
    expect(outbox.get(digest.id)).toMatchObject({ state: "skipped", reason: "stale after disconnect" });
    expect(outbox.get(item.id)?.state).toBe("sent");
    expect(sentTexts()).toEqual(["tin đã duyệt"]);
  });

  it("knows after a restart how long it was away: last night's reply and nudge to a family are dropped, what is still in time goes out", async () => {
    build(vn(21, 0));
    group("g1", "control");
    group("g3", "main");
    await run(20 * MIN);
    const reply = outbox.enqueue(msg("g3", "trả lời"), o("reply", { priority: 1 }));
    const nudge = outbox.enqueue(msg("g3", "nhắc bài"), o("nudge", { priority: 2 }));
    await dispatcher.stop(); // the PC is switched off with both still waiting
    build(vn(8, 0, 0, 19));
    const today = outbox.enqueue(msg("g3", "nhắc lịch hôm nay"), o("today", { priority: 2 }));
    await run(5 * MIN);
    expect([reply, nudge].map((r) => outbox.get(r.id)?.reason)).toEqual(["stale after disconnect", "stale after disconnect"]);
    expect(outbox.get(today.id)?.state).toBe("sent");
    expect(sentTexts()).toEqual(["nhắc lịch hôm nay"]);
  });

  it("keeps a reply that waited less than 2 hours, and a digest of the same day", async () => {
    group("g1", "control");
    channel.disconnect(1006);
    outbox.enqueue(msg("g1", "trả lời"), o("reply", { priority: 1 }));
    outbox.enqueue(msg("g1", "Tin buổi sáng"), o("digest", { priority: 3 }));
    await run(90 * MIN);
    channel.reconnect();
    await clock.advance(5 * MIN);
    expect(sentTexts().sort()).toEqual(["Tin buổi sáng", "trả lời"]);
  });
});
