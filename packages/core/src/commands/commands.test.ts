import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { openDatabase, type Db } from "../db/database.js";
import { migrate } from "../db/migrate.js";
import { coreMigrations } from "../settings/core-migrations.js";
import { Directory } from "../directory/directory.js";
import { EventBus } from "../events/bus.js";
import type { CoreEvents } from "../events/types.js";
import { defineAction } from "./action.js";
import { AuditLog } from "./audit.js";
import { CommandBus, type AskPort } from "./bus.js";
import { chainResolvers, cutOriginal, RuleIntentResolver, type IntentResolver } from "./intent.js";
import { ModeRegistry } from "./modes.js";
import type { ApproverSpec, Requester } from "./types.js";

let clockNow = new Date("2026-12-18T10:00:00Z");
const now = clockNow;
const clock = { now: () => clockNow };
let dir: string;
let db: Db;
let directory: Directory;
let modes: ModeRegistry;
let bus: CommandBus;
let events: EventBus<CoreEvents>;
let emitted: string[];
let enqueued: { text?: string | undefined; key: string; feature: string }[];

class FakeAsk implements AskPort {
  deadlines: (Date | undefined)[] = [];
  opened: { approver: ApproverSpec; textVi: string; continuation: { action: string; args: unknown; requester: Requester; reason: string } }[] = [];
  approved = new Set<string>();
  openApproval(o: FakeAsk["opened"][number] & { deadline?: Date }) {
    this.opened.push(o);
    this.deadlines.push(o.deadline);
    return { id: `ask${this.opened.length}`, code: `#A${this.opened.length}` };
  }
  isApproved(id: string) { return this.approved.has(id); }
}
let ask: FakeAsk;

const person = (zaloId: string, threadId = "t1"): Requester => ({ kind: "person", zaloId, threadId });
const logger = { info: () => {}, warn: () => {}, error: () => {} };

beforeEach(() => {
  clockNow = now;
  dir = mkdtempSync(join(tmpdir(), "linglot-cmd-"));
  db = openDatabase(join(dir, "c.db"));
  migrate(db, coreMigrations(), { clock, ownerOrder: ["core"] });
  directory = new Directory(db, clock);
  directory.registerRoles(["gv"]);
  directory.grantRole("bqlPerson", "bql");
  directory.grantRole("gvB17", "gv", { classId: "B1.7" });
  modes = new ModeRegistry(db, { clock, directory });
  modes.declare("x", { defaultMode: "auto" });
  events = new EventBus<CoreEvents>();
  emitted = [];
  events.on("action.done", (e) => { emitted.push(`${e.action}:${e.status}`); });
  enqueued = [];
  ask = new FakeAsk();
  bus = new CommandBus({
    db, clock, directory, modes, events, ask, log: logger,
    outbox: {
      enqueue: (m, o) => { enqueued.push({ text: m.text, key: o.idempotencyKey, feature: o.feature }); return { id: "o" + enqueued.length, duplicate: false, dropped: false }; },
    },
  });
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

let runs = 0;
const greet = (over: Partial<Parameters<typeof defineAction<{ name: string; classId?: string | undefined }>>[0]> = {}) =>
  defineAction({
    id: "x/greet",
    feature: "x",
    args: z.object({ name: z.string().min(1), classId: z.string().optional() }),
    permission: ["scheduler", "role:bql", "role:gv(own-class)"],
    scope: (a) => a.classId,
    idempotencyKey: (a) => a.name,
    run: (ctx, a) => {
      runs++;
      ctx.send({ threadId: "g1", threadKind: "group", text: `hi ${a.name}` });
      return Promise.resolve({ messageVi: "ok", data: a.name });
    },
    ...over,
  });
const cmd = (args: unknown, requester: Requester = { kind: "scheduler" }) => ({ action: "x/greet", args, requester, reason: "test" });

describe("CommandBus", () => {
  beforeEach(() => { runs = 0; bus.register(greet()); });

  it("refuses a family tool that could show a read-back or an approval, or reach past its thread", () => {
    const base = { feature: "f", args: z.object({}), permission: ["everyone" as const], idempotencyKey: () => "k", run: () => Promise.resolve({}) };
    expect(() => bus.register(defineAction({ ...base, id: "f.a", family: "notice" }))).toThrow(/noConfirm/);
    expect(() => bus.register(defineAction({ ...base, id: "f.b", family: "notice", noConfirm: true, requiresApproval: { role: "bql" } }))).toThrow(/noConfirm/);
    expect(() => bus.register(defineAction({ ...base, id: "f.c", family: "read", noConfirm: true }))).toThrow(/readOnly/);
    expect(() => bus.register(defineAction({ ...base, id: "f.d", family: "notice", noConfirm: true, reach: "class" }))).toThrow(/thread/);
    expect(() => bus.register(defineAction({ ...base, id: "f.e", family: "notice", noConfirm: true, reach: "thread", classWide: true }))).toThrow(/classWide/);
    expect(() => bus.register(defineAction({ ...base, id: "f.f", noConfirm: true, quietInThread: true }))).toThrow(/quietInThread/);
    bus.register(defineAction({ ...base, id: "f.ok", family: "notice", noConfirm: true, reach: "thread" }));
    bus.register(defineAction({ ...base, id: "f.wide", family: "read", classWide: true, readOnly: true, noConfirm: true }));
    expect(bus.summaries(person("stranger")).find((a) => a.id === "f.wide")).toMatchObject({ family: "read", classWide: true, reach: "read" });
    expect(bus.info("f.ok")).toMatchObject({ family: "notice" });
  });

  it("rejects invalid args with a Vietnamese message", async () => {
    const o = await bus.run(cmd({ name: "" }));
    expect(o.status).toBe("invalid");
    expect(o.messageVi).toMatch(/chưa hợp lệ/);
    expect(runs).toBe(0);
  });

  it("checks own-class roles against the action's scope", async () => {
    expect((await bus.run(cmd({ name: "a", classId: "B1.7" }, person("gvB17")))).status).toBe("done");
    const denied = await bus.run(cmd({ name: "b", classId: "B2.2" }, person("gvB17")));
    expect(denied.status).toBe("denied");
    expect(denied.messageVi).toBeTruthy();
    expect((await bus.run(cmd({ name: "c" }, person("gvB17")))).status).toBe("denied");
    expect((await bus.run(cmd({ name: "d" }, person("stranger")))).status).toBe("denied");
    expect((await bus.run(cmd({ name: "e" }, person("bqlPerson")))).status).toBe("done");
  });

  it("passes a plain role:x rule only for a global grant or a grant for the action's class (or a level covering it)", async () => {
    bus.register(greet({ id: "x/plainGv", permission: ["role:gv"] }));
    const run = (name: string, who: string, classId?: string) =>
      bus.run({ ...cmd({ name, ...(classId !== undefined ? { classId } : {}) }, person(who)), action: "x/plainGv" });
    expect((await run("a", "gvB17", "B1.7")).status).toBe("done");
    // A GV of class A never passes a plain rule for class B, nor one without a class.
    expect((await run("b", "gvB17", "B2.2")).status).toBe("denied");
    expect((await run("c", "gvB17")).status).toBe("denied");
    directory.grantRole("gvAll", "gv");
    expect((await run("d", "gvAll", "B2.2")).status).toBe("done");
    expect((await run("e", "stranger", "B1.7")).status).toBe("denied");
  });

  it("lets a level's grant act on its classes through the pack's class scopes, and no other level's", async () => {
    const scoped = new CommandBus({ db, clock, directory, modes, outbox: { enqueue: () => ({ id: "o", duplicate: false, dropped: false }) }, events, log: logger, classScopes: (c) => [c.split(".")[0] ?? c] });
    directory.registerRoles(["chuyen_mon"]);
    directory.grantRole("cmB2", "chuyen_mon", { classId: "B2" });
    scoped.register(greet({ id: "x/cm", permission: ["role:chuyen_mon"] }));
    const run = (name: string, classId: string) => scoped.run({ action: "x/cm", args: { name, classId }, requester: person("cmB2"), reason: "test" });
    expect((await run("a", "B2.2")).status).toBe("done");
    expect((await run("b", "B1.7")).status).toBe("denied");
  });

  it("lets the role held anywhere pass a role:x(any-class) rule", async () => {
    bus.register(greet({ id: "x/anyGv", permission: ["role:gv(any-class)"] }));
    expect((await bus.run({ ...cmd({ name: "a" }, person("gvB17")), action: "x/anyGv" })).status).toBe("done");
    expect((await bus.run({ ...cmd({ name: "b", classId: "B2.2" }, person("gvB17")), action: "x/anyGv" })).status).toBe("done");
    expect((await bus.run({ ...cmd({ name: "c" }, person("stranger")), action: "x/anyGv" })).status).toBe("denied");
    expect((await bus.run({ ...cmd({ name: "d" }, person("bqlPerson")), action: "x/anyGv" })).status).toBe("denied");
  });

  it("lets the admin page and an admin person pass every role rule, but not the scheduler rule", async () => {
    directory.grantRole("adm", "admin");
    expect((await bus.run(cmd({ name: "a" }, { kind: "admin-page" }))).status).toBe("done");
    expect((await bus.run(cmd({ name: "b", classId: "B2.2" }, person("adm")))).status).toBe("done");
    bus.register(greet({ id: "x/sched", permission: ["scheduler"] }));
    expect((await bus.run({ ...cmd({ name: "c" }, { kind: "admin-page" }), action: "x/sched" })).status).toBe("denied");
    expect((await bus.run({ ...cmd({ name: "c" }, person("adm")), action: "x/sched" })).status).toBe("denied");
  });

  it("lists only the actions a requester might run", () => {
    bus.register(greet({ id: "x/sched", permission: ["scheduler"] }));
    expect(bus.summaries(person("gvB17")).map((a) => a.id)).toEqual(["x/greet"]);
    expect(bus.summaries(person("stranger"))).toEqual([]);
    expect(bus.summaries({ kind: "scheduler" }).map((a) => a.id)).toEqual(["x/greet", "x/sched"]);
  });

  it("keeps internal actions out of the list, marks hidden ones, and lets 'everyone' pass for any person only", async () => {
    bus.register(greet({ id: "x/step", internal: true }));
    bus.register(greet({ id: "x/open", permission: ["everyone"], noConfirm: true, hiddenFromHelp: true }));
    expect(bus.summaries(person("stranger"))).toEqual([{ id: "x/open", feature: "x", hidden: true, noConfirm: true, reach: "multi" }]);
    expect(bus.summaries({ kind: "scheduler" }).map((s) => s.id)).not.toContain("x/step");
    expect(bus.summaries({ kind: "scheduler" }).map((s) => s.id)).not.toContain("x/open");
    expect((await bus.run({ ...cmd({ name: "o" }, person("stranger")), action: "x/open" })).status).toBe("done");
    // an internal action can still be run through the bus itself
    expect((await bus.run({ ...cmd({ name: "i" }), action: "x/step" })).status).toBe("done");
  });

  it("refuses an action that describes its approval in one language only", () => {
    expect(() => bus.register(greet({ id: "x/d1", describeVi: () => "Gửi?" }))).toThrow(/describeVi and describeEn/);
    expect(() => bus.register(greet({ id: "x/d2", describeVi: () => "Gửi?", describeEn: () => "Send?" }))).not.toThrow();
  });

  it("refuses to register an 'everyone' action that asks for approval or lacks noConfirm", () => {
    expect(() => bus.register(greet({ id: "x/e1", permission: ["everyone"] }))).toThrow(/noConfirm/);
    expect(() => bus.register(greet({ id: "x/e2", permission: ["everyone"], noConfirm: true, requiresApproval: { role: "bql" } }))).toThrow(/noConfirm/);
    expect(() => bus.register(greet({ id: "x/e3", permission: ["everyone"], noConfirm: true }))).not.toThrow();
  });

  it("gives an approved run who approved it", async () => {
    modes.set("x", "confirm", { kind: "admin-page" }, "test");
    let seen: string | undefined;
    bus.register(greet({ id: "x/who", run: (ctx) => { seen = ctx.approvedBy; return Promise.resolve({}); } }));
    ask.approved.add("ask1");
    (ask as unknown as { approverOf: (id: string) => string }).approverOf = () => "bqlPerson";
    const first = await bus.run({ ...cmd({ name: "w" }), action: "x/who" });
    expect(first.status).toBe("awaiting_confirmation");
    const done = await bus.run({ ...cmd({ name: "w" }), action: "x/who", confirmed: true, confirmedBy: { askId: first.askId as string } });
    expect(done.status).toBe("done");
    expect(seen).toBe("bqlPerson");
  });

  it("in confirm mode asks for no approval for a noConfirm action, and builds the approval text from the view", async () => {
    modes.set("x", "confirm", { kind: "admin-page" }, "test");
    bus.register(greet({ id: "x/read", noConfirm: true }));
    expect((await bus.run({ ...cmd({ name: "r" }), action: "x/read" })).status).toBe("done");
    expect((await bus.run(cmd({ name: "needs" }))).status).toBe("awaiting_confirmation");
  });

  it("never throws when an action.done handler fails", async () => {
    events.on("action.done", () => { throw new Error("handler"); });
    expect((await bus.run(cmd({ name: "a" }))).status).toBe("done");
    const noisy = new CommandBus({
      db, clock, directory, modes, log: logger, outbox: { enqueue: () => ({ id: "o", duplicate: false, dropped: false }) },
      events: { emit: () => Promise.reject(new Error("emit")) },
    });
    noisy.register(greet({ id: "x/n" }));
    expect((await noisy.run({ ...cmd({ name: "n" }), action: "x/n" })).status).toBe("done");
  });

  it("runs once per idempotency key", async () => {
    expect((await bus.run(cmd({ name: "a" }))).status).toBe("done");
    const second = await bus.run(cmd({ name: "a" }));
    expect(second.status).toBe("duplicate");
    expect(second.result?.data).toBe("a");
    expect(runs).toBe(1);
    expect(enqueued).toEqual([{ text: "hi a", key: "x/greet:a#0", feature: "x" }]);
  });

  it("does not run the same key twice at the same time", async () => {
    const [a, b] = await Promise.all([bus.run(cmd({ name: "a" })), bus.run(cmd({ name: "a" }))]);
    expect([a.status, b.status].sort()).toEqual(["done", "duplicate"]);
    expect(runs).toBe(1);
  });

  it("turns a throwing run into an error outcome, audits it and keeps working", async () => {
    bus.register(greet({ id: "x/boom", run: () => Promise.reject(new Error("kaboom")) }));
    const o = await bus.run({ ...cmd({ name: "a" }), action: "x/boom" });
    expect(o.status).toBe("error");
    expect(o.messageVi).toBeTruthy();
    expect(new AuditLog(db).list({ action: "x/boom" })).toMatchObject([{ status: "error", actor: "scheduler", reason: "test" }]);
    expect((await bus.run(cmd({ name: "ok" }))).status).toBe("done");
    // an error is not remembered: the same command may be retried
    expect((await bus.run({ ...cmd({ name: "a" }), action: "x/boom" })).status).toBe("error");
  });

  it("writes one audit row and one action.done event per command", async () => {
    const o = await bus.run(cmd({ name: "a" }, person("bqlPerson")));
    const rows = new AuditLog(db).list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: o.auditId, actor: "person:bqlPerson", action: "x/greet", status: "done", args: { name: "a" } });
    expect(emitted).toEqual(["x/greet:done"]);
    await bus.run(cmd({ name: "" }));
    expect(emitted).toEqual(["x/greet:done", "x/greet:invalid"]);
  });

  it("drops commands of a feature that is off or undeclared", async () => {
    modes.set("x", "off", { kind: "admin-page" }, "test");
    expect((await bus.run(cmd({ name: "a" }))).status).toBe("dropped");
    bus.register(greet({ id: "y/other", feature: "undeclared" }));
    expect((await bus.run({ ...cmd({ name: "a" }), action: "y/other" })).status).toBe("dropped");
    expect(runs).toBe(0);
  });

  it("runs in shadow mode with ctx.mode shadow, and a shadow run never blocks the real one", async () => {
    const seen: string[] = [];
    bus.register(greet({ id: "x/sh", run: (ctx) => { seen.push(ctx.mode); return Promise.resolve({}); } }));
    modes.set("x", "shadow", { kind: "admin-page" }, "test");
    expect((await bus.run({ ...cmd({ name: "mon" }), action: "x/sh" })).status).toBe("done");
    expect((await bus.run({ ...cmd({ name: "mon" }), action: "x/sh" })).status).toBe("duplicate");
    modes.set("x", "auto", { kind: "admin-page" }, "go live");
    expect((await bus.run({ ...cmd({ name: "mon" }), action: "x/sh" })).status).toBe("done");
    expect(seen).toEqual(["shadow", "auto"]);
    expect((await bus.run({ ...cmd({ name: "mon" }), action: "x/sh" })).status).toBe("duplicate");
  });

  describe("approval", () => {
    beforeEach(() => { modes.set("x", "confirm", { kind: "admin-page" }, "test"); });

    it("opens one approval in confirm mode and does not run", async () => {
      const o = await bus.run(cmd({ name: "a" }, person("bqlPerson")));
      expect(o).toMatchObject({ status: "awaiting_confirmation", askId: "ask1", askCode: "#A1" });
      expect(runs).toBe(0);
      expect(ask.opened).toHaveLength(1);
      expect(ask.opened[0]?.approver).toEqual({ role: "bql" });
      expect(ask.opened[0]?.continuation).toMatchObject({ action: "x/greet", args: { name: "a" }, reason: "test" });
    });

    it("does not open a second approval while one is pending", async () => {
      await bus.run(cmd({ name: "a" }));
      const again = await bus.run(cmd({ name: "a" }));
      expect(again).toMatchObject({ status: "awaiting_confirmation", askId: "ask1" });
      expect(ask.opened).toHaveLength(1);
    });

    it("runs the continuation once after the ask is approved, also across a new bus", async () => {
      await bus.run(cmd({ name: "a" }));
      ask.approved.add("ask1");
      const bus2 = new CommandBus({ db, clock, directory, modes, events, ask, log: logger, outbox: { enqueue: () => ({ id: "o", duplicate: false, dropped: false }) } });
      bus2.register(greet());
      const done = await bus2.run({ ...cmd({ name: "a" }), confirmed: true, confirmedBy: { askId: "ask1" } });
      expect(done.status).toBe("done");
      expect(runs).toBe(1);
      expect((await bus2.run({ ...cmd({ name: "a" }), confirmed: true, confirmedBy: { askId: "ask1" } })).status).toBe("duplicate");
      expect(runs).toBe(1);
    });

    it("refuses confirmed:true without a matching approved ask", async () => {
      await bus.run(cmd({ name: "a" }));
      expect((await bus.run({ ...cmd({ name: "a" }), confirmed: true })).status).toBe("denied");
      expect((await bus.run({ ...cmd({ name: "a" }), confirmed: true, confirmedBy: { askId: "ask1" } })).status).toBe("denied");
      ask.approved.add("ask9");
      expect((await bus.run({ ...cmd({ name: "a" }), confirmed: true, confirmedBy: { askId: "ask9" } })).status).toBe("denied");
      expect((await bus.run({ ...cmd({ name: "zzz" }), confirmed: true, confirmedBy: { askId: "ask1" } })).status).toBe("denied");
      expect(runs).toBe(0);
    });

    it("re-checks permission of the original requester on confirmation", async () => {
      await bus.run(cmd({ name: "a" }, person("bqlPerson")));
      ask.approved.add("ask1");
      expect((await bus.run({ ...cmd({ name: "a" }, person("stranger")), confirmed: true, confirmedBy: { askId: "ask1" } })).status).toBe("denied");
    });

    it("uses the action's approver, with the class filled in for own-class", async () => {
      bus.register(greet({ id: "x/own", approver: () => ({ role: "gv", ownClass: true }) }));
      await bus.run({ ...cmd({ name: "a", classId: "B1.7" }), action: "x/own" });
      expect(ask.opened[0]?.approver).toEqual({ role: "gv", ownClass: true, classId: "B1.7" });
    });

    it("refuses a confirmation whose content differs from the approved one", async () => {
      await bus.run(cmd({ name: "a", classId: "B1.7" }, person("bqlPerson")));
      ask.approved.add("ask1");
      const other = await bus.run({ ...cmd({ name: "a", classId: "B2.2" }, person("bqlPerson")), confirmed: true, confirmedBy: { askId: "ask1" } });
      expect(other).toMatchObject({ status: "denied", messageVi: "Nội dung khác với bản đã duyệt" });
      directory.grantRole("bql2", "bql");
      const who = await bus.run({ ...cmd({ name: "a", classId: "B1.7" }, person("bql2")), confirmed: true, confirmedBy: { askId: "ask1" } });
      expect(who).toMatchObject({ status: "denied", messageVi: "Nội dung khác với bản đã duyệt" });
      expect(runs).toBe(0);
      const ok = await bus.run({ ...cmd({ name: "a", classId: "B1.7" }, person("bqlPerson")), confirmed: true, confirmedBy: { askId: "ask1" } });
      expect(ok.status).toBe("done");
      expect(new AuditLog(db).list({ action: "x/greet" })[0]).toMatchObject({ confirmedBy: "ask1", status: "done" });
    });

    it("releases the pending row when the confirmed command fails validation or permission", async () => {
      await bus.run(cmd({ name: "a" }, person("bqlPerson")));
      ask.approved.add("ask1");
      const bad = await bus.run({ ...cmd({ name: "a" }, person("stranger")), confirmed: true, confirmedBy: { askId: "ask1" } });
      expect(bad.status).toBe("denied");
      expect((await bus.run(cmd({ name: "a" }, person("bqlPerson")))).askId).toBe("ask2");
      ask.approved.add("ask2");
      const inv = await bus.run({ ...cmd({ name: "" }, person("bqlPerson")), confirmed: true, confirmedBy: { askId: "ask2" } });
      expect(inv.status).toBe("invalid");
      expect(new AuditLog(db).list({ action: "x/greet" })[0]).toMatchObject({ status: "invalid", confirmedBy: "ask2" });
      expect((await bus.run(cmd({ name: "a" }, person("bqlPerson")))).askId).toBe("ask3");
    });

    it("passes a deadline and treats an open approval past it as stale", async () => {
      const t0 = new Date(now);
      await bus.run(cmd({ name: "a" }));
      expect(ask.deadlines[0]?.getTime()).toBe(t0.getTime() + 24 * 3_600_000);
      clockNow = new Date(t0.getTime() + 25 * 3_600_000);
      const again = await bus.run(cmd({ name: "a" }));
      expect(again).toMatchObject({ status: "awaiting_confirmation", askId: "ask2" });
      expect(ask.opened).toHaveLength(2);
      ask.approved.add("ask1");
      expect((await bus.run({ ...cmd({ name: "a" }), confirmed: true, confirmedBy: { askId: "ask1" } })).status).toBe("denied");
    });

    it("refuses an own-class approver when the action has no class", async () => {
      bus.register(greet({ id: "x/own", approver: () => ({ role: "gv", ownClass: true }) }));
      const o = await bus.run({ ...cmd({ name: "a" }), action: "x/own" });
      expect(o.status).toBe("error");
      expect(ask.opened).toHaveLength(0);
    });

    it("lets requiresApproval override the approver", async () => {
      bus.register(greet({ id: "x/both", approver: () => ({ role: "gv" }), requiresApproval: { zaloIds: ["boss"] } }));
      await bus.run({ ...cmd({ name: "a" }), action: "x/both" });
      expect(ask.opened[0]?.approver).toEqual({ zaloIds: ["boss"] });
    });

    it("lets a released approval be asked again", async () => {
      await bus.run(cmd({ name: "a" }));
      bus.releasePending("ask1");
      expect((await bus.run(cmd({ name: "a" }))).askId).toBe("ask2");
    });

    it("reports an error when no ask port is wired", async () => {
      const bare = new CommandBus({ db, clock, directory, modes, events, log: logger, outbox: { enqueue: () => ({ id: "o", duplicate: false, dropped: false }) } });
      bare.register(greet());
      expect((await bare.run(cmd({ name: "a" }))).status).toBe("error");
    });
  });

  it("skips requiresApproval in shadow mode and marks its sends as drafts", async () => {
    const forced: (boolean | undefined)[] = [];
    const sb = new CommandBus({
      db, clock: { now: () => clockNow }, directory, modes, events, ask, log: logger,
      outbox: { enqueue: (_m, o) => { forced.push(o.forceDraft); return { id: "o", duplicate: false, dropped: false }; } },
    });
    sb.register(greet({ id: "x/must", requiresApproval: { role: "bql" } }));
    modes.set("x", "shadow", { kind: "admin-page" }, "t");
    expect((await sb.run({ ...cmd({ name: "a" }), action: "x/must" })).status).toBe("done");
    modes.set("x", "auto", { kind: "admin-page" }, "t");
    expect((await sb.run({ ...cmd({ name: "b" }), action: "x/must" })).status).toBe("awaiting_confirmation");
    expect(forced).toEqual([true]);
    expect(ask.opened).toHaveLength(1);
  });

  it("requiresApproval applies even in auto mode", async () => {
    bus.register(greet({ id: "x/must", requiresApproval: (a) => ({ zaloIds: [a.name] }) }));
    const o = await bus.run({ ...cmd({ name: "boss" }), action: "x/must" });
    expect(o.status).toBe("awaiting_confirmation");
    expect(ask.opened[0]?.approver).toEqual({ zaloIds: ["boss"] });
    expect(runs).toBe(0);
  });
});

describe("ModeRegistry", () => {
  it("is off for an undeclared feature and uses the declared default", () => {
    expect(modes.get("nope")).toBe("off");
    modes.declare("d", { defaultMode: "shadow" });
    expect(modes.get("d")).toBe("shadow");
  });

  it("refuses auto unless bql, admin or the admin page asks", () => {
    modes.declare("f", { defaultMode: "off" });
    expect(() => modes.set("f", "auto", person("gvB17"), "r")).toThrow();
    expect(() => modes.set("f", "auto", { kind: "scheduler" }, "r")).toThrow();
    modes.set("f", "confirm", person("gvB17"), "r");
    modes.set("f", "auto", person("bqlPerson"), "r");
    expect(modes.get("f")).toBe("auto");
    modes.set("f", "shadow", { kind: "admin-page" }, "r");
    modes.set("f", "auto", { kind: "admin-page" }, "r");
    directory.grantRole("adm", "admin");
    modes.set("f", "auto", person("adm"), "r");
  });

  it("enforces maxMode and persists across registries", () => {
    modes.declare("m", { defaultMode: "shadow", maxMode: "confirm" });
    expect(() => modes.set("m", "auto", { kind: "admin-page" }, "r")).toThrow();
    expect(() => modes.declare("bad", { defaultMode: "auto", maxMode: "shadow" })).toThrow();
    modes.set("m", "confirm", { kind: "admin-page" }, "r");
    const again = new ModeRegistry(db, { clock, directory });
    again.declare("m", { defaultMode: "shadow", maxMode: "confirm" });
    expect(again.get("m")).toBe("confirm");
    again.declare("m", { defaultMode: "shadow", maxMode: "shadow" });
    expect(again.get("m")).toBe("shadow");
  });

  it("refuses an unknown feature", () => {
    expect(() => modes.set("ghost", "shadow", { kind: "admin-page" }, "r")).toThrow();
  });
});

describe("intents", () => {
  const allowed = [{ id: "a/status", feature: "a" }, { id: "a/broadcast", feature: "a" }];
  const input = (text: string) => ({ text, requester: { kind: "scheduler" } as Requester, threadKind: "dm" as const, allowed });
  const rules = new RuleIntentResolver([
    { action: "a/status", feature: "a", patterns: [/^trang thai$/], args: () => ({}) },
    {
      action: "a/broadcast", feature: "a",
      patterns: [/^gui cac nhom thu nghiem:\s*(.+)$/],
      args: (m, original) => ({ body: cutOriginal(m, original, 1) }),
    },
  ]);

  it("matches 'trang thai' from NFD 'Trạng thái'", async () => {
    const i = await rules.resolve(input("Trạng thái".normalize("NFD")));
    expect(i).toMatchObject({ action: "a/status", source: "rule", confidence: 1 });
  });

  it("cuts argument values from the original text with their diacritics", async () => {
    const i = await rules.resolve(input("gửi các nhóm thử nghiệm: Mai nghỉ học"));
    expect(i).toMatchObject({ action: "a/broadcast", args: { body: "Mai nghỉ học" } });
    const d = await rules.resolve(input("Gửi các nhóm thử nghiệm:   Đi học đúng giờ  ".normalize("NFD")));
    expect(d?.args).toEqual({ body: "Đi học đúng giờ" });
  });

  it("accepts patterns with g or y flags without carrying state between calls", async () => {
    const r = new RuleIntentResolver([{ action: "a/status", feature: "a", patterns: [/trang thai/gy], args: () => ({}) }]);
    expect((await r.resolve(input("trang thai")))?.action).toBe("a/status");
    expect((await r.resolve(input("trang thai")))?.action).toBe("a/status");
  });

  it("ignores actions that are not allowed and returns null for no match", async () => {
    expect(await rules.resolve({ ...input("trang thai"), allowed: [] })).toBeNull();
    expect(await rules.resolve(input("xin chao"))).toBeNull();
  });

  it("chains resolvers: first non-null with confidence of at least 0.7", async () => {
    const low: IntentResolver = { resolve: () => Promise.resolve({ action: "low", args: {}, confidence: 0.5, source: "ai" }) };
    const nul: IntentResolver = { resolve: () => Promise.resolve(null) };
    const high: IntentResolver = { resolve: () => Promise.resolve({ action: "high", args: {}, confidence: 0.7, source: "ai" }) };
    expect((await chainResolvers(nul, low, high).resolve(input("x")))?.action).toBe("high");
    expect(await chainResolvers(nul, low).resolve(input("x"))).toBeNull();
    expect((await chainResolvers(rules, high).resolve(input("trang thai")))?.action).toBe("a/status");
  });
});
