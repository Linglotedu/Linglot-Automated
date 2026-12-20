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
let alerts: { level: string; key: string }[];
let outbox: Outbox;

/** Wires every service on the shared database. Calling it again simulates a restart; `without` leaves actions unregistered (a feature that failed to load). */
function build(without: string[] = []): void {
  channel = new FakeChannel({ clock });
  const settings = new SettingsRegistry(db, { now: () => clock.now(), logger: { warn: () => {} } });
  registerOutboxSettings(settings);
  applyOutboxLimits(settings, SMALL_OUTBOX_LIMITS);
  directory = new Directory(db, clock);
  const archive = new Archive(db, clock);
  events = new EventBus<CoreEvents>();
  finished = [];
  alerts = [];
  events.on("alert.raised", (a) => void alerts.push({ level: a.level, key: a.key }));
  events.on("workflow.finished", (e) => void finished.push({ id: e.workflowId, outcome: e.outcome }));
  outbox = new Outbox(db, { clock, settings });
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
  const register = bus.register.bind(bus);
  bus.register = (a) => { if (!without.includes(a.id)) register(a); };
  bus.register(
    defineAction({
      id: "x/broadcast", feature: "x", args: z.object({ text: z.string() }), permission: ["role:bql"],
      idempotencyKey: (a) => `bc:${a.text}`, requiresApproval: { role: "bql" }, describeVi: (a) => `Gửi "${a.text}" tới các nhóm?`, describeEn: (a) => `Send "${a.text}" to the groups?`,
      run: (_ctx, a) => { ran.push({ text: a.text }); return Promise.resolve({}); },
    }),
  );
  bus.register(
    defineAction({
      id: "x/post", feature: "x", args: z.object({ text: z.string(), rev: z.number(), at: z.string().optional() }), permission: ["role:bql"],
      idempotencyKey: (a) => `post:${a.rev}`, requiresApproval: { role: "bql" }, describeVi: (a) => `Nguyên văn: ${a.text}`, describeEn: (a) => `Word for word: ${a.text}`,
      revise: (a, edit) => ({ ...a, text: edit, rev: a.rev + 1 }),
      run: (ctx, a) => { ctx.send({ threadId: "g-class", threadKind: "group", text: a.text }); return Promise.resolve({ messageVi: "Dạ em gửi rồi ạ." }); },
    }),
  );
  bus.register(
    defineAction({
      id: "x/said", feature: "x", args: z.object({}), permission: ["role:bql"], idempotencyKey: () => "said", requiresApproval: { role: "bql" },
      run: () => Promise.resolve({ messageVi: "Đã gửi lịch cho 3 nhóm.", messageEn: "Sent the schedule to 3 groups." }),
    }),
  );
  bus.register(
    defineAction({
      id: "x/says-itself", feature: "x", args: z.object({}), permission: ["role:bql"], idempotencyKey: () => "says-itself", requiresApproval: { role: "bql" },
      run: (ctx) => {
        ctx.send({ threadId: GROUP, threadKind: "group", text: "Xong rồi, lịch đã gửi." }, { idempotencyKey: "says-itself:reply" });
        return Promise.resolve({ messageVi: "Xong rồi, lịch đã gửi." });
      },
    }),
  );
  bus.register(
    defineAction({
      id: "x/note", feature: "x", args: z.object({ askOutcome: z.object({ outcome: z.string(), text: z.string().optional() }).passthrough() }), permission: ["role:bql"],
      idempotencyKey: () => "note", run: (_ctx, a) => { ran.push({ text: a.askOutcome.text ?? "" }); return Promise.resolve({}); },
    }),
  );
  bus.register(
    defineAction({
      id: "x/boom", feature: "x", args: z.object({}), permission: ["role:bql"], idempotencyKey: () => "boom", requiresApproval: { role: "bql" },
      run: () => Promise.reject(new Error("boom")),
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
  it("is sent with its code and approved by another approver's thumbs-up on the bot's message", async () => {
    directory.grantRole("bql2", "bql");
    const a = await openBroadcast();
    expect(a.code).toBe("#A1");
    expect(texts()[0]).toContain("#A1");
    reply({ senderId: "bql2", kind: "reaction", reaction: { emoji: "👍", targetMsgId: msgIdOf(a.id) } });
    await asks.idle();
    expect(consumed).toEqual([true]);
    expect(asks.result(a.id)).toEqual({ outcome: "approved", by: "bql2" });
    expect(ran).toEqual([{ text: "Mai nghỉ học" }]);
    expect(finished.some((f) => f.id === a.id && f.outcome === "approved")).toBe(true);
  });

  it('is approved by "#A1 ok" and the action runs once', async () => {
    const a = await openBroadcast();
    reply({ text: `${a.code} ok` });
    reply({ text: `${a.code} ok` });
    await asks.idle();
    expect(consumed).toEqual([true, true]);
    expect(ran).toHaveLength(1);
    await flush();
    expect(texts().filter((t) => t.startsWith("Đã duyệt #A1"))).toHaveLength(1);
    expect(texts().filter((t) => t.startsWith("Yêu cầu #A1 đã được xử lý rồi"))).toHaveLength(1);
  });

  it("is approved by a quote of the bot's message with a plain yes", async () => {
    const a = await openBroadcast();
    reply({ text: "Đồng ý", quote: { msgId: msgIdOf(a.id), senderId: "bot" } });
    await asks.idle();
    expect(asks.result(a.id).outcome).toBe("approved");
  });

  it('keeps the approval open on "ok, nhưng đổi sang B2.3", says exactly what to type, and approves on a later polite ok', async () => {
    const a = await openBroadcast();
    reply({ text: `${a.code} ok, nhưng đổi sang B2.3` });
    reply({ text: `${a.code} ok à` });
    await flush();
    expect(consumed).toEqual([true, true]);
    expect(asks.result(a.id).outcome).toBe("open");
    expect(texts().filter((t) => t.startsWith("Chưa duyệt #A1. Gõ '#A1 ok' để duyệt hoặc '#A1 không' để từ chối."))).toHaveLength(2);
    expect(ran).toEqual([]);
    const notes = JSON.parse((db.prepare("SELECT notes_json FROM asks WHERE id = ?").get(a.id) as { notes_json: string }).notes_json) as { text: string }[];
    expect(notes.map((n) => n.text)).toEqual(["ok, nhưng đổi sang B2.3", "ok à"]);
    reply({ text: "dạ ok", quote: { msgId: msgIdOf(a.id), senderId: "bot" } });
    await asks.idle();
    expect(ran).toHaveLength(1);
  });

  it.each(["@Linglot #A1 ok", "#A1 ok ạ", "#A1 ok nhé", "Linglot #A1 dạ ok", "#A1 ok cô", "dạ #A1 đồng ý ạ", "@Linglot #A1 không ạ"])(
    'reads "%s" as a plain answer: the bot\'s name, a mention and polite words around it are dropped',
    async (text) => {
      const a = await openBroadcast();
      reply({ text });
      await asks.idle();
      expect(asks.result(a.id).outcome).toBe(text.includes("không") ? "rejected" : "approved");
    },
  );

  /** Past the small per-thread limits of these tests, so every reply is out. */
  const LONG = 15 * 60_000;

  it("takes a bare duyệt or không for the only open approval of a group, a bare ok never, and asks which when two are open", async () => {
    const a = await openBroadcast();
    reply({ text: "ok" });
    expect(asks.result(a.id).outcome).toBe("open");
    reply({ text: "Duyệt nhé em" });
    await flush(LONG);
    expect(asks.result(a.id)).toEqual({ outcome: "approved", by: "bql1" });
    const b = await openBroadcast("Lớp B");
    const c = await openBroadcast("Lớp C");
    reply({ text: "duyệt" });
    await flush(LONG);
    expect([asks.result(b.id).outcome, asks.result(c.id).outcome]).toEqual(["open", "open"]);
    expect(texts().at(-1)).toContain("ghi mã yêu cầu");
    reply({ text: `${c.code} không` });
    await flush(LONG);
    reply({ text: "không" });
    await flush(LONG);
    expect([asks.result(b.id).outcome, asks.result(c.id).outcome]).toEqual(["rejected", "rejected"]);
    expect(ran.map((r) => r.text)).toEqual(["Mai nghỉ học"]);
  });

  it('turns "sửa: …" into a new draft that needs its own yes, and sends only the approved words', async () => {
    directory.upsertGroup({ zaloId: "g-class", name: "B1.9 NHÓM CHÍNH", memberCount: 3 });
    await bus.run({ action: "x/post", args: { text: "Mai nghỉ", rev: 0 }, requester: person("bql1"), reason: "test" });
    await flush(LONG);
    reply({ text: "sửa: Ngày mai lớp mình nghỉ học nhé." });
    await flush(LONG);
    expect(texts().at(-1)).toContain("Nguyên văn: Ngày mai lớp mình nghỉ học nhé.");
    expect(asks.openAsks()).toHaveLength(1);
    reply({ text: "duyệt" });
    await flush(LONG);
    expect(channel.sent.filter((m) => m.threadId === "g-class").map((m) => m.text)).toEqual(["Ngày mai lớp mình nghỉ học nhé."]);
    expect(texts().some((t) => t.includes("bị từ chối"))).toBe(false);
  });

  it("lets the owner's answer win while the message still waits, and says so when it has gone", async () => {
    directory.upsertGroup({ zaloId: "g-class", name: "B1.9 NHÓM CHÍNH", memberCount: 3 });
    directory.grantRole("owner", "bql");
    directory.grantRole("owner", "owner");
    const open = async (rev: number): Promise<{ id: string; code: string }> => {
      const out = await bus.run({ action: "x/post", args: { text: `Tin ${rev}`, rev }, requester: person("bql1"), reason: "test" });
      await flush(LONG);
      return { id: out.askId as string, code: out.askCode as string };
    };
    const sent = (): (string | undefined)[] => channel.sent.filter((m) => m.threadId === "g-class").map((m) => m.text);
    // Approved by the coordinator, refused by the owner before it left.
    const a = await open(1);
    await dispatcher.stop();
    reply({ text: "duyệt" });
    await asks.idle();
    reply({ senderId: "owner", text: "không" });
    await flush(LONG);
    expect(sent()).toEqual([]);
    expect(asks.result(a.id)).toMatchObject({ outcome: "rejected", by: "owner" });
    expect(texts().some((t) => t.includes("tin chưa được gửi"))).toBe(true);
    // Refused by the coordinator, approved by the owner.
    await open(2);
    reply({ text: "không" });
    await flush(LONG);
    reply({ senderId: "owner", text: "duyệt" });
    await flush(LONG);
    expect(sent()).toEqual(["Tin 2"]);
    // Gone already: she is told, and a bare word in ordinary talk changes nothing.
    const c = await open(3);
    reply({ text: "duyệt" });
    await flush(LONG);
    const before = texts().length;
    reply({ senderId: "owner", text: "không" });
    await flush(LONG);
    expect(texts()).toHaveLength(before);
    reply({ senderId: "owner", text: `${c.code} không` });
    await flush(LONG);
    expect(sent()).toEqual(["Tin 2", "Tin 3"]);
    expect(texts().at(-1)).toContain("không rút lại được");
    // Another approver cannot overturn anything.
    directory.grantRole("bql2", "bql");
    reply({ senderId: "bql2", text: `${c.code} không` });
    await flush(LONG);
    expect(texts().at(-1)).toContain("đã được xử lý rồi");
  });

  it("never falls through to another open ask when the reply names or quotes a closed one", async () => {
    const a = await openBroadcast("Một");
    const b = await openBroadcast("Hai");
    reply({ text: `${a.code} ok` });
    await asks.idle();
    reply({ text: "ok", quote: { msgId: msgIdOf(a.id), senderId: "bot" } });
    reply({ text: `${a.code} ok` });
    await flush(1_500_000);
    expect(consumed).toEqual([true, true, true]);
    expect(asks.result(b.id).outcome).toBe("open");
    expect(ran).toEqual([{ text: "Một" }]);
    expect(texts().filter((t) => t.startsWith("Yêu cầu #A1 đã được xử lý rồi."))).toHaveLength(2);
    reply({ senderId: "stranger", text: `${a.code} ok` });
    expect(consumed.at(-1)).toBe(false);
  });

  it("in a DM, accepts a bare ok for the one open approval, but not a command or a closed ask's quote", async () => {
    const a1 = asks.ask({ to: { zaloIds: ["p1"] }, approver: { zaloIds: ["p1"] }, textVi: "Một?", kind: "approval" });
    const a2 = asks.ask({ to: { zaloIds: ["p1"] }, approver: { zaloIds: ["p1"] }, textVi: "Hai?", kind: "approval" });
    await flush();
    const dm = (over: Partial<IncomingEvent>): void => channel.deliver({ threadId: "p1", threadKind: "user", senderId: "p1", ...over });
    dm({ text: "ok" }); // two open: not guessed
    dm({ text: `${a1.code} ok` });
    dm({ text: "gửi thông báo cho các nhóm" }); // a command flows on
    expect(consumed).toEqual([true, true, false]);
    expect(asks.result(a2.id).outcome).toBe("open");
    dm({ text: "ok", quote: { msgId: msgIdOf(a1.id), senderId: "bot" } });
    expect(asks.result(a2.id).outcome).toBe("open");
    dm({ text: "ok" });
    expect(asks.result(a2.id).outcome).toBe("approved");
  });

  it("tells the thread once how an approval ended", async () => {
    const a = await openBroadcast("Một");
    reply({ text: `${a.code} không` });
    await flush();
    expect(texts().filter((t) => t.startsWith("#A1 đã bị từ chối."))).toHaveLength(1);
    const b = await openBroadcast("Hai");
    await flush(25 * HOUR);
    expect(asks.result(b.id).outcome).toBe("expired");
    expect(texts().filter((t) => t.startsWith("#A2 đã hết hạn, chưa có gì được gửi."))).toHaveLength(1);
  });

  it("treats an approval that arrives after its deadline, before the expiry timer ran, as expired and runs nothing", async () => {
    const a = await openBroadcast();
    // The deadline passes while the timer has not run yet (the scheduler is busy or stopped).
    await scheduler.stop();
    await clock.advance(25 * HOUR);
    expect(asks.result(a.id).outcome).toBe("open");
    const queued: { text: string; textEn?: string }[] = [];
    const enqueue = outbox.enqueue.bind(outbox);
    outbox.enqueue = (m, o) => {
      queued.push({ text: m.text ?? "", ...(m.textEn === undefined ? {} : { textEn: m.textEn }) });
      return enqueue(m, o);
    };
    reply({ text: `${a.code} ok` });
    await asks.idle();
    expect(consumed).toEqual([true]);
    expect(asks.result(a.id)).toEqual({ outcome: "expired" });
    expect(asks.isApproved(a.id)).toBe(false);
    expect(ran).toEqual([]);
    expect(finished.some((f) => f.id === a.id && f.outcome === "expired")).toBe(true);
    await flush();
    expect(texts().some((t) => t.includes("Đã duyệt"))).toBe(false);
    const late = texts().find((t) => t.startsWith("#A1 đã hết hạn lúc 10:00 19/12"));
    expect(late).toBeDefined();
    expect(late).toContain("gõ lại lệnh");
    const lateEn = queued.find((m) => m.text.startsWith("#A1 đã hết hạn lúc"))?.textEn;
    expect(lateEn).toMatch(/^#A1 expired at 10:00 19\/12, so this answer does not count; nothing was sent or changed\. If it is still needed, type the command again/);
    expect(texts().filter((t) => t.startsWith("#A1 đã hết hạn, chưa có gì được gửi."))).toHaveLength(1);
    // The action stays free: the same command opens a new approval.
    const again = await bus.run({ action: "x/broadcast", args: { text: "Mai nghỉ học" }, requester: person("bql1"), reason: "test" });
    expect(again.status).toBe("awaiting_confirmation");
  });

  it("treats a thumbs-up after the deadline as expired too", async () => {
    directory.grantRole("bql2", "bql");
    const a = await openBroadcast();
    await scheduler.stop();
    await clock.advance(24 * HOUR);
    reply({ senderId: "bql2", kind: "reaction", reaction: { emoji: "👍", targetMsgId: msgIdOf(a.id) } });
    await asks.idle();
    expect(asks.result(a.id).outcome).toBe("expired");
    expect(ran).toEqual([]);
  });

  it("still takes a late answer while the approval would pass on to the next person instead of expiring", async () => {
    const a = asks.ask({ to: { zaloIds: ["p1"] }, approver: { zaloIds: ["p1"] }, textVi: "Duyệt?", kind: "approval", deadline: new Date(clock.now().getTime() + HOUR), escalateTo: ["boss1"] });
    await flush();
    await scheduler.stop();
    await clock.advance(2 * HOUR);
    channel.deliver({ threadId: "p1", threadKind: "user", senderId: "p1", text: `${a.code} ok` });
    await asks.idle();
    expect(asks.result(a.id).outcome).toBe("approved");
  });

  it("ignores a thumbs-up on a message that is not an ask, a self-event, and a thread-only approver answering elsewhere", async () => {
    const a = asks.ask({ to: { threadId: "g-other" }, approver: { threadId: "g-other" }, textVi: "Duyệt?", kind: "approval" });
    await flush();
    reply({ kind: "reaction", reaction: { emoji: "👍", targetMsgId: "unrelated" } });
    reply({ fromSelf: true, text: `${a.code} ok` });
    reply({ text: `${a.code} ok` }); // bql1, but in another thread
    expect(consumed).toEqual([false, false, false]);
    channel.deliver({ threadId: "g-other", senderId: "bql1", text: `${a.code} ok` });
    expect(asks.result(a.id).outcome).toBe("approved");
  });

  it("does not count the requester's own thumbs-up, and says once how to approve", async () => {
    const a = await openBroadcast();
    const before = texts().length;
    reply({ kind: "reaction", reaction: { emoji: "👍", targetMsgId: msgIdOf(a.id) } });
    reply({ kind: "reaction", reaction: { emoji: "👍", targetMsgId: msgIdOf(a.id) } });
    await flush();
    expect(consumed).toEqual([true, true]);
    expect(asks.result(a.id).outcome).toBe("open");
    expect(ran).toEqual([]);
    expect(texts().slice(before)).toEqual([
      "👍 của người gửi yêu cầu không tính là duyệt #A1. Muốn duyệt, gõ '#A1 ok', hoặc nhờ một người khác trong ban quản lý thả 👍 vào bản xem trước.",
    ]);
    reply({ text: `${a.code} ok` });
    await asks.idle();
    expect(asks.result(a.id).outcome).toBe("approved");
  });

  it("does not count a thumbs-up on another bot message that names the code, and says once how to approve", async () => {
    directory.grantRole("bql2", "bql");
    const a = await openBroadcast();
    outbox.enqueue({ threadId: GROUP, threadKind: "group", text: `Mình đã đưa bản xem trước vào nhóm điều hành, chờ duyệt (${a.code}).` }, { priority: 1, idempotencyKey: "said", feature: "x", correlationId: "c" });
    await flush();
    const said = (db.prepare("SELECT sent_msg_id FROM outbox WHERE idempotency_key = 'said'").get() as { sent_msg_id: string }).sent_msg_id;
    const before = texts().length;
    reply({ senderId: "bql2", kind: "reaction", reaction: { emoji: "👍", targetMsgId: said } });
    reply({ senderId: "bql2", kind: "reaction", reaction: { emoji: "👍", targetMsgId: said } });
    await flush();
    expect(asks.result(a.id).outcome).toBe("open");
    expect(texts().slice(before)).toEqual(["👍 này không nằm trên bản xem trước nên chưa duyệt #A1. Muốn duyệt, thả 👍 vào bản xem trước hoặc gõ '#A1 ok'."]);
  });

  it("answers an approval only where it was asked or in a DM: a code written in a class group changes nothing and gets no reply", async () => {
    const a = await openBroadcast();
    const before = texts().length;
    const inClass = (text: string): void => channel.deliver({ threadId: "g-main", senderId: "bql1", text });
    inClass(`${a.code} cái này là gì vậy`);
    inClass(`${a.code} ok`);
    await flush();
    expect(consumed).toEqual([false, false]);
    expect(asks.result(a.id).outcome).toBe("open");
    reply({ text: `${a.code} ok` });
    await flush();
    expect(asks.result(a.id).outcome).toBe("approved");
    inClass(`${a.code} ok`);
    await flush();
    expect(consumed.at(-1)).toBe(false);
    expect(channel.sent.slice(before).some((m) => m.threadId === "g-main")).toBe(false);
  });

  it("accepts a role approver's answer in a direct message", async () => {
    const a = await openBroadcast();
    channel.deliver({ threadId: "bql1", threadKind: "user", senderId: "bql1", text: `${a.code} ok` });
    await asks.idle();
    expect(asks.result(a.id).outcome).toBe("approved");
  });

  it("refuses a GV of another class for an own-class approval", () => {
    directory.registerRoles(["gv"]);
    directory.grantRole("gvB17", "gv", { classId: "B1.7" });
    directory.grantRole("gvB23", "gv", { classId: "B2.3" });
    const a = asks.ask({ to: { threadId: GROUP }, approver: { role: "gv", ownClass: true, classId: "B2.3" }, textVi: "Duyệt?", kind: "approval" });
    reply({ senderId: "gvB17", text: `${a.code} ok` });
    expect(consumed).toEqual([false]);
    reply({ senderId: "gvB23", text: `${a.code} ok` });
    expect(asks.result(a.id).outcome).toBe("approved");
  });

  it("keeps an approved continuation pending while its action is not loaded, and runs it once when it is back", async () => {
    const a = await openBroadcast();
    await shutdown();
    build(["x/broadcast"]); // the feature failed to load after the restart
    reply({ text: `${a.code} ok` });
    await asks.idle();
    const state = (id: string): string | null => (db.prepare("SELECT continuation FROM asks WHERE id = ?").get(id) as { continuation: string | null }).continuation;
    expect(state(a.id)).toBe("pending");
    expect(alerts).toContainEqual({ level: "warn", key: `ask-continuation-pending:${a.id}` });
    await shutdown();
    build(); // fixed: the action is registered again
    await asks.idle();
    expect(state(a.id)).toBe("done");
    expect(ran).toEqual([{ text: "Mai nghỉ học" }]);
    await shutdown();
    build();
    await asks.idle();
    expect(ran).toHaveLength(1);
  });

  it("marks an approval failed, with an alert, when the approved command can never run", async () => {
    const a = asks.ask({
      to: { threadId: GROUP }, approver: { role: "bql" }, textVi: "Duyệt?", kind: "approval", onResolved: { action: "x/missing", args: {} },
    });
    await flush();
    reply({ text: `${a.code} ok` });
    await asks.idle();
    const state = (id: string): string | null => (db.prepare("SELECT continuation FROM asks WHERE id = ?").get(id) as { continuation: string | null }).continuation;
    expect(state(a.id)).toBe("failed");
    expect(alerts).toContainEqual({ level: "critical", key: `ask-continuation-failed:${a.id}` });
    const out = await bus.run({ action: "x/boom", args: {}, requester: person("bql1"), reason: "t" });
    await flush();
    reply({ text: `${out.askCode as string} ok` });
    await asks.idle();
    expect(state(out.askId as string)).toBe("failed");
    expect(alerts).toContainEqual({ level: "critical", key: `ask-continuation-failed:${out.askId as string}` });
  });

  it("tells the approver what the action did instead of the bare 'approved', once", async () => {
    const out = await bus.run({ action: "x/said", args: {}, requester: person("bql1"), reason: "t" });
    await flush();
    reply({ text: `${out.askCode as string} ok` });
    await asks.idle();
    await flush();
    expect(texts().filter((t) => t.startsWith("Đã gửi lịch cho 3 nhóm."))).toHaveLength(1);
    expect(texts().some((t) => t.startsWith("Đã duyệt #A"))).toBe(false);
  });

  it("sends nothing more when the action already wrote to the approver's thread", async () => {
    const out = await bus.run({ action: "x/says-itself", args: {}, requester: person("bql1"), reason: "t" });
    await flush();
    reply({ text: `${out.askCode as string} ok` });
    await asks.idle();
    await flush();
    expect(texts().filter((t) => t.includes("Xong rồi"))).toHaveLength(1);
    expect(texts().some((t) => t.startsWith("Đã duyệt #A"))).toBe(false);
  });

  it("says plainly that an approved action failed, with the reason", async () => {
    const out = await bus.run({ action: "x/boom", args: {}, requester: person("bql1"), reason: "t" });
    await flush();
    reply({ text: `${out.askCode as string} ok` });
    await asks.idle();
    await flush();
    expect(texts().filter((t) => t.startsWith(`Đã duyệt ${out.askCode as string} nhưng chưa thực hiện được: `))).toHaveLength(1);
  });

  it("answers in the thread the approver used: their DM gets the result, the asked group the short confirmation", async () => {
    const out = await bus.run({ action: "x/said", args: {}, requester: person("bql1"), reason: "t" });
    await flush();
    reply({ text: `${out.askCode as string} ok`, threadId: "dm-bql1", threadKind: "user" });
    await asks.idle();
    await flush();
    expect(channel.sent.filter((m) => m.threadId === "dm-bql1").map((m) => m.text)).toEqual(["Đã gửi lịch cho 3 nhóm."]);
    expect(channel.sent.filter((m) => m.threadId === GROUP && (m.text ?? "").startsWith("Đã duyệt #A"))).toHaveLength(1);
  });

  it("rejects on a plain no", async () => {
    const a = await openBroadcast();
    reply({ text: `${a.code} Không` });
    await asks.idle();
    expect(asks.result(a.id).outcome).toBe("rejected");
    expect(ran).toEqual([]);
  });

  it("is approved by a thumbs-up on any part of an approval split for length", async () => {
    const long = Array.from({ length: 60 }, (_, i) => `Dòng ${i} của một thông báo rất dài.`).join("\n");
    const a = await openBroadcast(long);
    const parts = db.prepare("SELECT msg_id FROM ask_targets WHERE ask_id = ? ORDER BY rowid").all(a.id) as { msg_id: string | null }[];
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.msg_id !== null)).toBe(true);
    directory.grantRole("bql2", "bql");
    reply({ senderId: "bql2", kind: "reaction", reaction: { emoji: "👍", targetMsgId: parts.at(-1)!.msg_id! } });
    await asks.idle();
    expect(asks.result(a.id).outcome).toBe("approved");
    expect(ran).toEqual([{ text: long }]);
  });

  it.each(["yes", "Approve", "OK", "đồng ý", "👍"])('approves on the strict word "%s" in either language', async (word) => {
    const a = await openBroadcast();
    reply({ text: `${a.code} ${word}` });
    await asks.idle();
    expect(asks.result(a.id).outcome).toBe("approved");
  });

  it.each(["no", "Reject", "cancel", "từ chối", "hủy"])('rejects on the strict word "%s" in either language', async (word) => {
    const a = await openBroadcast();
    reply({ text: `${a.code} ${word}` });
    await asks.idle();
    expect(asks.result(a.id).outcome).toBe("rejected");
  });

  it("stays strict in English too: a near word or a yes with a change is not an approval", async () => {
    const a = await openBroadcast();
    reply({ text: `${a.code} yess` });
    reply({ text: `${a.code} yes, but change it to B2.3` });
    reply({ text: `${a.code} ok nhưng đổi giờ ạ` });
    reply({ text: `@Linglot ${a.code} có ok không` });
    await flush();
    expect(asks.result(a.id).outcome).toBe("open");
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
    expect(texts().slice(before)).toEqual(["Linglot chưa rõ bạn trả lời yêu cầu nào — vui lòng ghi mã yêu cầu."]);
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

  it("a question is not approved by a thumbs-up, and an ok quoted to it is just the answer", async () => {
    const q = asks.ask({ to: { zaloIds: ["gv1"] }, textVi: "Em có dạy thứ 7 không?", kind: "question" });
    await flush();
    reply({ kind: "reaction", senderId: "gv1", threadId: "gv1", reaction: { emoji: "👍", targetMsgId: msgIdOf(q.id) } });
    expect(consumed).toEqual([false]);
    reply({ senderId: "gv1", threadId: "gv1", threadKind: "user", text: "ok" }); // no code, no quote: flows on
    expect(consumed).toEqual([false, false]);
    reply({ senderId: "gv1", threadId: "gv1", threadKind: "user", text: "ok", quote: { msgId: msgIdOf(q.id), senderId: "bot" } });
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
    expect(texts()[1]?.endsWith("(Trả lời bằng cách trích dẫn tin này hoặc ghi mã #E…)")).toBe(true);
    reply({ senderId: "gv1", threadId: "gv1", threadKind: "user", text: "Dạ em nộp rồi", quote: { msgId: msgIdOf(q.id), senderId: "bot" } });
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
    reply({ senderId: "boss1", threadId: "boss1", threadKind: "user", text: `${q.code} Mình trực` });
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

  it("keeps an answer that arrives before the workflow is registered and delivers it on register", async () => {
    const id = engine.start(wf, { n: 0 });
    await engine.idle();
    await flush();
    await shutdown();
    build(); // no register yet
    await flush(1000);
    reply({ text: "#E1 có" });
    await asks.idle();
    expect(engine.state(id)).toBe("waiting");
    expect((db.prepare("SELECT notified FROM asks WHERE code = '#E1'").get() as { notified: number }).notified).toBe(0);
    engine.register(wf);
    await asks.idle();
    await engine.idle();
    expect(engine.state(id)).toBe("confirmed");
    expect((db.prepare("SELECT notified FROM asks WHERE code = '#E1'").get() as { notified: number }).notified).toBe(1);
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
