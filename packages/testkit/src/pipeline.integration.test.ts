import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  Archive, Asks, CommandBus, coreMigrations, defineAction, Directory, Dispatcher, EventBus, Limiter, migrate, ModeRegistry, openDatabase, Outbox,
  Pipeline, registerOutboxSettings, registerPipelineSettings, RuleIntentResolver, Scheduler, SettingsRegistry, vnDate,
  type CoreEvents, type Db, type IncomingEvent,
} from "@linglot/core";
import { FakeChannel } from "./fake-channel.js";
import { FakeClock } from "./fake-clock.js";

const CONTROL = "g-control";
const TEST = "g-test";
const MAIN = "g-main";
const noop = { info: () => {}, warn: () => {}, error: () => {} };

let dir: string;
let db: Db;
let clock: FakeClock;
let channel: FakeChannel;
let directory: Directory;
let settings: SettingsRegistry;
let events: EventBus<CoreEvents>;
let dispatcher: Dispatcher;
let scheduler: Scheduler;
let asks: Asks;
let bus: CommandBus;
let pipeline: Pipeline;
let seen: string[];
let ran: string[];
let resolverCalls: string[];
let failArchive: boolean;
let failResolver: boolean;
let alertKeys: string[];

function build(): void {
  channel = new FakeChannel({ clock });
  settings = new SettingsRegistry(db, { now: () => clock.now(), logger: { warn: () => {} } });
  registerOutboxSettings(settings);
  registerPipelineSettings(settings);
  directory = new Directory(db, clock);
  const archive = new Archive(db, clock);
  events = new EventBus<CoreEvents>();
  const outbox = new Outbox(db, { clock, settings });
  const limiter = new Limiter(db, { settings, lastIncomingAt: (t) => archive.lastIncomingAt(t) });
  const pinned = () => ({ controlGroupId: CONTROL, testGroupId: TEST });
  dispatcher = new Dispatcher({ outbox, limiter, channel, directory, archive, bus: events, settings, clock, random: () => 0.5, allowedThreads: () => undefined, pinned });
  scheduler = new Scheduler({ db, clock, bus: events, log: noop, jobs: () => [], ctxOf: () => undefined, settingsOf: () => ({}), resyncMs: 365 * 86_400_000 });
  const modes = new ModeRegistry(db, { clock, directory });
  modes.declare("x", { defaultMode: "auto" });
  asks = new Asks({ db, clock, schedule: scheduler, outbox, directory, events, commands: () => bus, defaultThreadId: () => CONTROL, log: noop });
  bus = new CommandBus({ db, clock, directory, modes, outbox, events, ask: asks, log: noop });
  bus.register(
    defineAction({
      id: "x/status", feature: "x", args: z.object({}), permission: ["role:bql"], idempotencyKey: () => `status:${ran.length}`,
      run: () => { ran.push("status"); return Promise.resolve({ messageVi: "Mọi thứ đều ổn." }); },
    }),
  );
  bus.register(
    defineAction({
      id: "x/ok", feature: "x", args: z.object({}), permission: ["role:bql"], idempotencyKey: () => `ok:${ran.length}`,
      run: () => { ran.push("ok"); return Promise.resolve({ messageVi: "Đã chạy ok." }); },
    }),
  );
  bus.register(
    defineAction({
      id: "x/broadcast", feature: "x", args: z.object({}), permission: ["role:bql"], idempotencyKey: () => "bc", requiresApproval: { role: "bql" },
      run: () => Promise.resolve({}),
    }),
  );
  const rules = new RuleIntentResolver([
    { action: "x/status", feature: "x", patterns: [/^trang thai$/], args: () => ({}) },
    { action: "x/ok", feature: "x", patterns: [/^ok$/], args: () => ({}) },
  ]);
  const resolver = {
    resolve: (input: Parameters<RuleIntentResolver["resolve"]>[0] & { requester: never; threadKind: never }) => {
      resolverCalls.push(input.text);
      if (failResolver) return Promise.reject(new Error("resolver broke"));
      return rules.resolve(input);
    },
  };
  const flaky = {
    record: (e: IncomingEvent, o: { storeText: boolean }) => {
      if (failArchive) throw new Error("archive broke");
      return archive.record(e, o);
    },
  };
  pipeline = new Pipeline({
    archive: flaky, probe: rules, directory, events, asks, commands: bus, resolver, outbox, settings, pinned, clock, log: noop,
    meId: () => channel.status().account?.id,
  });
  void channel.start((e) => void pipeline.handle(e));
  events.on("message.received", (e) => void seen.push(e.msgId));
  events.on("alert.raised", (a) => void alertKeys.push(a.key));
  scheduler.start();
}

async function settle(ms = 30_000): Promise<void> {
  dispatcher.start();
  await clock.advance(ms);
  await asks.idle();
}

const texts = (): string[] => channel.sent.map((m) => m.text ?? "");
const row = (msgId: string) => db.prepare("SELECT * FROM messages WHERE msg_id = ?").get(msgId) as { text: string | null; direction: string; attachment_count: number } | undefined;
const say = (over: Partial<IncomingEvent>): void => channel.deliver({ threadId: CONTROL, senderId: "bql1", ...over });
const classify = (id: string, kind: "main" | "staff", classId?: string): void =>
  directory.classifyGroup(id, { kind, ...(classId ? { classId } : {}), confidence: 1, evidence: { source: "person", detail: "test", at: clock.now() } });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dữ liệu thử nghiệm-"));
  db = openDatabase(join(dir, "a.db"));
  clock = new FakeClock(vnDate(2026, 12, 18, 10, 0));
  migrate(db, coreMigrations(), { clock, ownerOrder: ["core"] });
  seen = [];
  ran = [];
  resolverCalls = [];
  failArchive = false;
  failResolver = false;
  alertKeys = [];
  build();
  directory.grantRole("bql1", "bql");
  directory.upsertGroup({ zaloId: CONTROL, name: "Điều hành", memberCount: 3 });
  directory.upsertGroup({ zaloId: TEST, name: "Thử nghiệm", memberCount: 3 });
  directory.upsertGroup({ zaloId: MAIN, name: "Lớp A1", memberCount: 20 });
  classify(MAIN, "main", "c1");
});
afterEach(async () => {
  await dispatcher.stop();
  await scheduler.stop();
  await asks.idle();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("pipeline", () => {
  it("archives and shows a mention in a main group to observers, without replying or storing text", async () => {
    say({ threadId: MAIN, senderId: "ph1", msgId: "m1", text: "Linglot ơi trạng thái", mentions: ["fake-account"] });
    say({ threadId: MAIN, senderId: "ph1", msgId: "m2", text: "trạng thái", quote: { msgId: "x", senderId: "fake-account" } });
    await settle();
    expect(seen).toEqual(["m1", "m2"]);
    expect(row("m1")).toMatchObject({ text: null, direction: "in" });
    expect(channel.sent).toEqual([]);
    expect(ran).toEqual([]);
  });

  it("runs a status request written in NFD in the control group and replies there", async () => {
    say({ msgId: "m1", text: "Trạng thái" });
    await settle();
    expect(ran).toEqual(["status"]);
    expect(texts()).toEqual(["Mọi thứ đều ổn."]);
    expect(channel.sent[0]?.threadId).toBe(CONTROL);
    expect(row("m1")?.text).toBe("Trạng thái");
    expect(db.prepare("SELECT idempotency_key FROM outbox").all()).toEqual([{ idempotency_key: "reply:m1" }]);
  });

  it("also works in the test group and in a DM from staff, and strips a leading name", async () => {
    say({ threadId: TEST, msgId: "m1", text: "trạng thái" });
    say({ threadId: "bql1", threadKind: "user", msgId: "m2", text: "Linglot, Trạng thái" });
    await settle(60_000);
    expect(ran).toEqual(["status", "status"]);
    expect(channel.sent.map((m) => m.threadId).sort()).toEqual(["bql1", TEST]);
  });

  it("does not answer ordinary chat in the control group, nor a DM from someone without a staff role", async () => {
    say({ msgId: "m1", text: "Mai ai trực lớp A1 nhỉ?" });
    say({ msgId: "m2", text: "xin chào cả nhà" });
    say({ threadId: "stranger", threadKind: "user", senderId: "stranger", msgId: "m3", text: "trạng thái", mentions: ["fake-account"] });
    await settle();
    expect(channel.sent).toEqual([]);
    expect(ran).toEqual([]);
    expect(seen).toEqual(["m1", "m2", "m3"]);
    expect(row("m3")?.text).toBeNull();
  });

  it("sends the help text only when explicitly addressed and no intent matched", async () => {
    say({ msgId: "m1", text: "linglot ơi bạn làm được gì" });
    say({ msgId: "m2", text: "bottle of water" });
    await settle();
    expect(channel.sent).toHaveLength(1);
    expect(texts()[0]).toContain("Mình là trợ lý Linglot");
    expect(texts()[0]).toContain("x/status");
  });

  it("handles a duplicate event once", async () => {
    say({ msgId: "dup", text: "trạng thái" });
    say({ msgId: "dup", text: "trạng thái" });
    await settle();
    expect(ran).toEqual(["status"]);
    expect(seen).toEqual(["dup"]);
    expect(channel.sent).toHaveLength(1);
  });

  it("stops a message typed on the bot's own account after archiving it", async () => {
    say({ msgId: "s1", text: "trạng thái", fromSelf: true, senderId: "fake-account" });
    await settle();
    expect(row("s1")?.direction).toBe("self");
    expect(seen).toEqual([]);
    expect(ran).toEqual([]);
    expect(channel.sent).toEqual([]);
  });

  it("lets an answer to an open approval be consumed before observers and intents", async () => {
    const out = await bus.run({ action: "x/broadcast", args: {}, requester: { kind: "person", zaloId: "bql1", threadId: CONTROL }, reason: "t" });
    await settle();
    expect(out.status).toBe("awaiting_confirmation");
    say({ msgId: "a1", text: `${out.askCode as string} ok` });
    say({ msgId: "a2", text: "ok" }); // not an answer (the code is missing, the thread is a group): an ordinary "ok" intent
    await settle();
    expect(asks.result(out.askId as string).outcome).toBe("approved");
    expect(seen).toEqual(["a2"]);
    expect(ran).toEqual(["ok"]);
  });

  it("keeps running the intent when an observer throws", async () => {
    events.on("message.received", () => { throw new Error("observer broke"); });
    say({ msgId: "m1", text: "trạng thái" });
    await settle();
    expect(ran).toEqual(["status"]);
    expect(channel.sent).toHaveLength(1);
  });

  it("keeps no family text by default, and stores it when archive.familyText is on", async () => {
    say({ threadId: MAIN, senderId: "ph1", msgId: "f1", text: "Cháu xin nghỉ ngày mai" });
    await settle(1);
    expect(row("f1")?.text).toBeNull();
    settings.setOverride("archive", "familyText", true, "test", "consent given");
    say({ threadId: MAIN, senderId: "ph1", msgId: "f2", text: "Cháu xin nghỉ ngày mai" });
    await settle(1);
    expect(row("f2")?.text).toBe("Cháu xin nghỉ ngày mai");
  });

  it("stores family text only for the class it is on for", async () => {
    directory.upsertGroup({ zaloId: "g-other", name: "Lớp B1", memberCount: 5 });
    classify("g-other", "main", "c2");
    settings.setOverride("archive", "familyText", true, "test", "consent given", "c1");
    say({ threadId: MAIN, senderId: "ph1", msgId: "f1", text: "một" });
    say({ threadId: "g-other", senderId: "ph2", msgId: "f2", text: "hai" });
    await settle(1);
    expect(row("f1")?.text).toBe("một");
    expect(row("f2")?.text).toBeNull();
  });

  it("marks a group inactive when the bot is removed, and follows renames and member counts", async () => {
    const group = (e: Partial<IncomingEvent>): void =>
      channel.deliver({ kind: "group", threadId: MAIN, senderId: "ph1", ...e });
    group({ msgId: "e1", groupEvent: { type: "renamed", name: "Lớp A1 (mới)" } });
    group({ msgId: "e2", groupEvent: { type: "member_joined", memberIds: ["a", "b"] } });
    group({ msgId: "e3", groupEvent: { type: "member_left", memberIds: ["a"] } });
    await settle(1);
    expect(directory.group(MAIN)).toMatchObject({ name: "Lớp A1 (mới)", memberCount: 21, active: true });
    await settle(1);
    group({ msgId: "e4", groupEvent: { type: "self_removed" } });
    await settle(1);
    expect(directory.group(MAIN)?.active).toBe(false);
    await settle();
    expect(channel.sent).toEqual([]);
  });

  it("never stores text for DMs from people without a staff role or for unclassified groups, even with familyText on", async () => {
    settings.setOverride("archive", "familyText", true, "test", "consent given");
    directory.upsertGroup({ zaloId: "g-new", name: "Nhóm lạ", memberCount: 4 });
    say({ threadId: "stranger", threadKind: "user", senderId: "stranger", msgId: "d1", text: "xin chào" });
    say({ threadId: "g-new", senderId: "ph1", msgId: "d2", text: "chưa phân loại" });
    say({ threadId: "g-never-seen", senderId: "ph1", msgId: "d3", text: "nhóm chưa biết" });
    say({ threadId: MAIN, senderId: "ph1", msgId: "d4", text: "đã phân loại" });
    await settle(1);
    expect([row("d1")?.text, row("d2")?.text, row("d3")?.text]).toEqual([null, null, null]);
    expect(row("d4")?.text).toBe("đã phân loại");
  });

  it("checks unaddressed control-room chat only with the rules-only probe, never the main resolver", async () => {
    say({ msgId: "m1", text: "Mai ai trực lớp A1 nhỉ?" });
    say({ msgId: "m2", text: "trạng thái" });
    await settle();
    expect(resolverCalls).toEqual([]);
    expect(ran).toEqual(["status"]);
    say({ msgId: "m3", text: "linglot trạng thái" });
    await settle(60_000);
    expect(resolverCalls).toEqual(["trạng thái"]);
  });

  it("raises an alert and carries on when archiving fails", async () => {
    failArchive = true;
    say({ msgId: "m1", text: "trạng thái" });
    await settle();
    expect(alertKeys).toEqual(["pipeline-error:archive"]);
    expect(ran).toEqual([]);
    expect(channel.sent).toEqual([]);
    failArchive = false;
    say({ msgId: "m2", text: "trạng thái" });
    await settle();
    expect(ran).toEqual(["status"]);
  });

  it("raises an alert and sends no reply when the resolver fails", async () => {
    failResolver = true;
    say({ msgId: "m1", text: "linglot trạng thái" });
    await settle();
    expect(alertKeys).toEqual(["pipeline-error:intent"]);
    expect(channel.sent).toEqual([]);
    expect(seen).toEqual(["m1"]);
  });

  it("abandons a hanging observer after the stage timeout, raises an alert and processes the next event", async () => {
    let hang = true;
    events.on("message.received", () => (hang ? new Promise<void>(() => {}) : undefined));
    say({ msgId: "h1", text: "trạng thái" });
    say({ msgId: "h2", text: "trạng thái" });
    await clock.advance(10_000);
    expect(alertKeys).toEqual([]);
    expect(row("h2")).toBeUndefined(); // still queued behind the hung stage
    await clock.advance(25_000);
    expect(alertKeys).toContain("pipeline-timeout:observers");
    expect(row("h2")).toBeDefined();
    hang = false;
    await settle(60_000);
    expect(ran.length).toBeGreaterThanOrEqual(1);
  });
});
