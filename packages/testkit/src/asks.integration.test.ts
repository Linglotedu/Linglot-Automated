import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  applyOutboxLimits, Archive, Asks, CommandBus, coreMigrations, defineAction, defineWorkflow, Directory, Dispatcher, EventBus, Limiter, migrate,
  ModeRegistry, openDatabase, Outbox, registerOutboxSettings, Scheduler, SettingsRegistry, SMALL_OUTBOX_LIMITS, vnDate, WorkflowEngine,
  type CoreEvents, type Db, type IncomingEvent,
} from "@linglot/core";
import { FakeChannel } from "./fake-channel.js";
import { FakeClock } from "./fake-clock.js";

const HOUR = 3_600_000;
const GROUP = "g-control";
const noop = { info: () => {}, warn: () => {}, error: () => {} };

let dir: string;
let db: Db;
let clock: FakeClock;
let channel: FakeChannel;
let directory: Directory;
let events: EventBus<CoreEvents>;
let finished: { id: string; outcome: string | undefined }[];
let dispatcher: Dispatcher;
let scheduler: Scheduler;
let asks: Asks;
let bus: CommandBus;
let engine: WorkflowEngine;
let consumed: boolean[];
let ran: { text: string }[];

/** Wires every service on the shared database. Calling it again simulates a restart. */
function build(): void {
  channel = new FakeChannel({ clock });
  const settings = new SettingsRegistry(db, { now: () => clock.now(), logger: { warn: () => {} } });
  registerOutboxSettings(settings);
  applyOutboxLimits(settings, SMALL_OUTBOX_LIMITS);
  directory = new Directory(db, clock);
  const archive = new Archive(db, clock);
  events = new EventBus<CoreEvents>();
  finished = [];
  events.on("workflow.finished", (e) => void finished.push({ id: e.workflowId, outcome: e.outcome }));
  const outbox = new Outbox(db, { clock, settings });
  const limiter = new Limiter(db, { settings, lastIncomingAt: (t) => archive.lastIncomingAt(t) });
  dispatcher = new Dispatcher({
    outbox, limiter, channel, directory, archive, bus: events, settings, clock, random: () => 0.5,
    allowedThreads: () => undefined, pinned: () => ({ controlGroupId: GROUP }),
  });
  scheduler = new Scheduler({
    db, clock, bus: events, log: noop, jobs: () => [], ctxOf: () => undefined, settingsOf: () => ({}), resyncMs: 365 * 86_400_000,
  });
  const modes = new ModeRegistry(db, { clock, directory });
  modes.declare("x", { defaultMode: "auto" });
  asks = new Asks({ db, clock, schedule: scheduler, outbox, directory, events, commands: () => bus, defaultThreadId: () => GROUP, log: noop });
  bus = new CommandBus({ db, clock, directory, modes, outbox, events, ask: asks, log: noop });
  bus.register(
    defineAction({
      id: "x/broadcast", feature: "x", args: z.object({ text: z.string() }), permission: ["role:bql"],
      idempotencyKey: (a) => `bc:${a.text}`, requiresApproval: { role: "bql" }, describeVi: (a) => `Gửi "${a.text}" tới các nhóm?`,
      run: (_ctx, a) => { ran.push({ text: a.text }); return Promise.resolve({}); },
    }),
  );
  bus.register(
    defineAction({
      id: "x/note", feature: "x", args: z.object({ askOutcome: z.object({ outcome: z.string(), text: z.string().optional() }).passthrough() }), permission: ["role:bql"],
      idempotencyKey: () => "note", run: (_ctx, a) => { ran.push({ text: a.askOutcome.text ?? "" }); return Promise.resolve({}); },
    }),
  );
  engine = new WorkflowEngine({ db, clock, schedule: scheduler, asks, events, log: noop });
  consumed = [];
  void channel.start((e: IncomingEvent) => void consumed.push(asks.tryConsume(e)));
  scheduler.start();
  asks.resume();
}

async function shutdown(): Promise<void> {
  await dispatcher.stop();
  await scheduler.stop();
  await asks.idle();
  await engine.idle();
}

/** Lets the dispatcher send what is queued (jitter and spacing included). */
async function flush(ms = 30_000): Promise<void> {
  dispatcher.start();
  await clock.advance(ms);
  await asks.idle();
}

const person = (zaloId: string) => ({ kind: "person" as const, zaloId, threadId: GROUP });
const texts = (): string[] => channel.sent.map((m) => m.text ?? "");
const msgIdOf = (askId: string): string => (db.prepare("SELECT msg_id FROM ask_targets WHERE ask_id = ? ORDER BY round, rowid LIMIT 1").get(askId) as { msg_id: string }).msg_id;
const reply = (over: Partial<IncomingEvent>): void => channel.deliver({ threadId: GROUP, senderId: "bql1", ...over });

async function openBroadcast(text = "Mai nghỉ học"): Promise<{ id: string; code: string }> {
  const out = await bus.run({ action: "x/broadcast", args: { text }, requester: person("bql1"), reason: "test" });
  expect(out.status).toBe("awaiting_confirmation");
  await flush();
  return { id: out.askId as string, code: out.askCode as string };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dữ liệu thử nghiệm-"));
  db = openDatabase(join(dir, "a.db"));
  clock = new FakeClock(vnDate(2026, 12, 18, 10, 0));
  migrate(db, coreMigrations(), { clock, ownerOrder: ["core"] });
  ran = [];
  build();
  directory.grantRole("bql1", "bql");
  directory.upsertGroup({ zaloId: GROUP, name: "Điều hành", memberCount: 3 });
});
afterEach(async () => {
  await shutdown();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("approvals", () => {
  it("is sent with its code and approved by a thumbs-up on the bot's message", async () => {
    const a = await openBroadcast();
    expect(a.code).toBe("#A1");
    expect(texts()[0]).toContain("#A1");
    reply({ kind: "reaction", reaction: { emoji: "👍", targetMsgId: msgIdOf(a.id) } });
    await asks.idle();
    expect(consumed).toEqual([true]);
    expect(asks.result(a.id)).toEqual({ outcome: "approved", by: "bql1" });
    expect(ran).toEqual([{ text: "Mai nghỉ học" }]);
    expect(finished.some((f) => f.id === a.id && f.outcome === "approved")).toBe(true);
  });

  it('is approved by "#A1 ok" and the action runs once', async () => {
    const a = await openBroadcast();
    reply({ text: `${a.code} ok` });
    reply({ text: `${a.code} ok` });
    await asks.idle();
    expect(consumed).toEqual([true, false]);
    expect(ran).toHaveLength(1);
  });

  it("is approved by a quote of the bot's message with a plain yes", async () => {
    const a = await openBroadcast();
    reply({ text: "Đồng ý", quote: { msgId: msgIdOf(a.id), senderId: "bot" } });
    await asks.idle();
    expect(asks.result(a.id).outcome).toBe("approved");
  });

  it('treats "ok, nhưng đổi sang B2.3" as an answer, not an approval, and frees the command to be asked again', async () => {
    const a = await openBroadcast();
    reply({ text: `${a.code} ok, nhưng đổi sang B2.3` });
    await asks.idle();
    expect(asks.result(a.id)).toEqual({ outcome: "answered", text: "ok, nhưng đổi sang B2.3", by: "bql1" });
    expect(ran).toEqual([]);
    const again = await bus.run({ action: "x/broadcast", args: { text: "Mai nghỉ học" }, requester: person("bql1"), reason: "again" });
    expect(again.status).toBe("awaiting_confirmation");
    expect(again.askId).not.toBe(a.id);
  });

  it("rejects on a plain no", async () => {
    const a = await openBroadcast();
    reply({ text: `${a.code} Không` });
    await asks.idle();
    expect(asks.result(a.id).outcome).toBe("rejected");
    expect(ran).toEqual([]);
  });

  it("ignores someone who may not approve, and lets the message flow on", async () => {
    const a = await openBroadcast();
    reply({ senderId: "stranger", text: `${a.code} ok` });
    reply({ senderId: "stranger", kind: "reaction", reaction: { emoji: "👍", targetMsgId: msgIdOf(a.id) } });
    await asks.idle();
    expect(consumed).toEqual([false, false]);
    expect(asks.result(a.id).outcome).toBe("open");
    expect(asks.isApproved(a.id)).toBe(false);
  });

  it("does not guess between two open asks: it asks for the code, once", async () => {
    const a = await openBroadcast("Một");
    await openBroadcast("Hai");
    const before = texts().length;
    reply({ text: "ok" });
    reply({ text: "ok" });
    await flush();
    expect(consumed).toEqual([true, true]);
    expect(texts().slice(before)).toEqual(["Linglot chưa rõ bạn trả lời yêu cầu nào — vui lòng ghi mã (#A…)"]);
    expect(asks.result(a.id).outcome).toBe("open");
    reply({ text: "chuyện khác" });
    expect(consumed.at(-1)).toBe(false);
  });
});

describe("questions", () => {
  it('answers "#E1 Lớp nghỉ thứ 5" with the original text, diacritics kept, even typed in NFD', async () => {
    const q = asks.ask({ to: { threadId: GROUP }, textVi: "Lớp B2.3 học bù khi nào?", kind: "question" });
    expect(q.code).toBe("#E1");
    await flush();
    reply({ text: `#e1 ${"Lớp nghỉ thứ 5".normalize("NFD")}`, senderId: "anyone" });
    await asks.idle();
    expect(await q.result()).toEqual({ outcome: "answered", text: "Lớp nghỉ thứ 5", by: "anyone" });
  });

  it("a question is not approved by a thumbs-up, and a bare ok is just the answer", async () => {
    const q = asks.ask({ to: { zaloIds: ["gv1"] }, textVi: "Em có dạy thứ 7 không?", kind: "question" });
    await flush();
    reply({ kind: "reaction", senderId: "gv1", threadId: "gv1", reaction: { emoji: "👍", targetMsgId: msgIdOf(q.id) } });
    expect(consumed).toEqual([false]);
    reply({ senderId: "gv1", threadId: "gv1", threadKind: "user", text: "ok" });
    await asks.idle();
    expect(asks.result(q.id)).toEqual({ outcome: "answered", text: "ok", by: "gv1" });
  });

  it("runs onResolved through the bus with the answer", async () => {
    asks.ask({ to: { threadId: GROUP }, textVi: "Ghi chú gì?", kind: "question", onResolved: { action: "x/note", args: {} } });
    await flush();
    reply({ text: "#E1 gặp phụ huynh" });
    await asks.idle();
    expect(ran).toEqual([{ text: "gặp phụ huynh" }]);
  });
});

describe("reminders, escalation and expiry", () => {
  it("sends the reminder at remindAt and nothing after the answer", async () => {
    const q = asks.ask({ to: { zaloIds: ["gv1"] }, textVi: "Em nộp điểm chưa?", kind: "question", remindAt: [new Date(clock.now().getTime() + HOUR), new Date(clock.now().getTime() + 2 * HOUR)] });
    await flush();
    expect(texts()).toHaveLength(1);
    await flush(HOUR);
    expect(texts()).toHaveLength(2);
    expect(texts()[1]).toContain("Nhắc: Em nộp điểm chưa?");
    reply({ senderId: "gv1", threadId: "gv1", threadKind: "user", text: "Dạ em nộp rồi" });
    await flush(HOUR);
    expect(texts()).toHaveLength(2);
    expect(asks.result(q.id).outcome).toBe("answered");
  });

  it("escalates to the next person at the deadline, then expires and frees the command", async () => {
    const out = await bus.run({ action: "x/broadcast", args: { text: "Gửi" }, requester: person("bql1"), reason: "t" });
    const a = { id: out.askId as string };
    // The bus approval has no deadline of its own beyond 24 h; use a question to test the chain with a short window.
    const q = asks.ask({ to: { zaloIds: ["gv1"] }, textVi: "Ai trực thứ 7?", kind: "question", deadline: new Date(clock.now().getTime() + HOUR), escalateTo: ["boss1"] });
    await flush();
    await flush(HOUR);
    expect(channel.sent.map((m) => m.threadId)).toContain("boss1");
    expect(texts().at(-1)).toContain("Chuyển tiếp");
    expect(asks.result(q.id).outcome).toBe("open");
    await flush(HOUR);
    expect(asks.result(q.id).outcome).toBe("expired");
    expect(finished.some((f) => f.id === q.id && f.outcome === "expired")).toBe(true);
    // the first approval's own 24 h deadline: it is released when it expires
    await flush(24 * HOUR);
    expect(asks.result(a.id).outcome).toBe("expired");
    const again = await bus.run({ action: "x/broadcast", args: { text: "Gửi" }, requester: person("bql1"), reason: "t" });
    expect(again.status).toBe("awaiting_confirmation");
    expect(again.askId).not.toBe(a.id);
  });

  it("lets the escalated person answer", async () => {
    const q = asks.ask({ to: { zaloIds: ["gv1"] }, textVi: "Ai trực?", kind: "question", deadline: new Date(clock.now().getTime() + HOUR), escalateTo: ["boss1"] });
    await flush(HOUR + 30_000);
    reply({ senderId: "boss1", threadId: "boss1", threadKind: "user", text: "Mình trực" });
    await asks.idle();
    expect(asks.result(q.id)).toEqual({ outcome: "answered", text: "Mình trực", by: "boss1" });
  });
});

describe("restart", () => {
  it("still resolves an approval after a restart and runs the action once", async () => {
    const a = await openBroadcast();
    await shutdown();
    build();
    await flush(1000);
    reply({ text: `${a.code} duyệt` });
    await asks.idle();
    expect(ran).toEqual([{ text: "Mai nghỉ học" }]);
    await shutdown();
    build();
    await flush(1000);
    expect(ran).toHaveLength(1);
    expect(asks.result(a.id).outcome).toBe("approved");
  });

  it("keeps its deadline timer across a restart", async () => {
    const q = asks.ask({ to: { zaloIds: ["gv1"] }, textVi: "Ai trực?", kind: "question", deadline: new Date(clock.now().getTime() + HOUR) });
    await shutdown();
    build();
    await flush(HOUR + 1000);
    expect(asks.result(q.id).outcome).toBe("expired");
  });

  it("never reuses a code", () => {
    const first = asks.ask({ to: { threadId: GROUP }, textVi: "a", kind: "question" });
    const second = asks.ask({ to: { threadId: GROUP }, textVi: "b", kind: "question" });
    expect([first.code, second.code]).toEqual(["#E1", "#E2"]);
  });
});

describe("workflow engine", () => {
  type S = "waiting" | "confirmed" | "timedout";
  const wf = defineWorkflow<S, { n: number; answer?: string }>({
    id: "t/wf", initial: "waiting", final: ["confirmed", "timedout"],
    states: {
      waiting: {
        onEnter: (ctx, data) => { data.n += 1; ctx.ask({ to: { threadId: GROUP }, textVi: "Xác nhận?", kind: "question" }); return Promise.resolve(); },
        on: { "ask.resolved": (_c, data, p) => { const t = (p as { text?: string }).text; if (t !== undefined) data.answer = t; return Promise.resolve("confirmed"); } },
        timeoutAfter: () => new Date(clock.now().getTime() + 5 * HOUR),
        onTimeout: () => Promise.resolve("timedout"),
      },
      confirmed: {},
      timedout: {},
    },
  });

  it("moves on an ask answer and survives a restart in between", async () => {
    const id = engine.start(wf, { n: 0 });
    await engine.idle();
    await flush();
    await shutdown();
    build();
    engine.register(wf);
    await flush(1000);
    reply({ text: "#E1 có" });
    await asks.idle();
    await engine.idle();
    expect(engine.state(id)).toBe("confirmed");
    expect(finished.some((f) => f.id === id && f.outcome === "confirmed")).toBe(true);
  });

  it("times out through the scheduler after a restart", async () => {
    const id = engine.start(wf, { n: 0 });
    await engine.idle();
    await shutdown();
    build();
    engine.register(wf);
    await flush(5 * HOUR + 1000);
    await engine.idle();
    expect(engine.state(id)).toBe("timedout");
  });
});
