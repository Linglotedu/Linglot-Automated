import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { coreMigrations, type Clock, EventBus, migrate, openDatabase, Scheduler, vnDate, type CoreEvents, type Db, type FeatureCtx, type JobDef } from "@linglot/core";
import { FakeClock } from "./fake-clock.js";

type Call = { classId?: string; scheduledFor: string; late: boolean };

let dir: string;
let db: Db;
let clock: FakeClock;
let alerts: CoreEvents["alert.raised"][];
let calls: Call[];
let jobs: { feature: string; job: JobDef }[];
let settings: Record<string, unknown>;
let classes: string[];
let failNext: boolean;
let scheduler: Scheduler;

const SAT = 19; // 2026-12-19 is a Saturday in Vietnam
const vn = (day: number, hh: number, mm = 0) => vnDate(2026, 12, day, hh, mm);


function make(over: { db?: Db; clock?: Clock; resyncMs?: number; ctx?: boolean } = {}): Scheduler {
  const bus = new EventBus<CoreEvents>();
  bus.on("alert.raised", (a) => void alerts.push(a));
  return new Scheduler({
    db: over.db ?? db, clock: over.clock ?? clock, bus, resyncMs: over.resyncMs ?? 365 * 86_400_000,
    log: { info: () => {}, warn: () => {}, error: () => {} },
    jobs: () => jobs,
    ctxOf: () => (over.ctx === false ? undefined : ({} as FeatureCtx)),
    settingsOf: (_f, classId) => (classId === undefined ? settings : { ...settings, ...(settings[classId] as object | undefined) }),
    listClasses: () => classes,
  });
}

const recorder = (): JobDef["run"] => (_ctx, info) => {
  calls.push({ ...(info.classId !== undefined ? { classId: info.classId } : {}), scheduledFor: info.scheduledFor.toISOString(), late: info.late });
  if (failNext) return Promise.reject(new Error("boom"));
  return Promise.resolve();
};

function addJob(over: Partial<JobDef> = {}): void {
  jobs.push({ feature: "hw", job: { id: "post", schedule: () => ({ cron: "0 17 * * 6" }), catchUpMinutes: 180, run: recorder(), ...over } });
}

/** A clock whose time can jump without firing timers, like a PC waking from sleep. */
class ManualClock implements Clock {
  timers: { at: number; fn: () => void }[] = [];
  constructor(public t: number) {}
  now(): Date { return new Date(this.t); }
  sleep(): Promise<void> { return Promise.resolve(); }
  setTimer(at: Date, fn: () => void): () => void {
    if (at.getTime() <= this.t) { fn(); return () => {}; }
    const e = { at: at.getTime(), fn };
    this.timers.push(e);
    return () => { this.timers = this.timers.filter((x) => x !== e); };
  }
  /** Fires only the earliest timer (the resync tick), the way a woken PC delivers one late timer first. */
  async fireEarliest(): Promise<void> {
    const e = [...this.timers].sort((a, b) => a.at - b.at)[0];
    if (!e) return;
    this.timers = this.timers.filter((x) => x !== e);
    e.fn();
    for (let i = 0; i < 20; i++) await new Promise<void>((r) => setImmediate(r));
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dữ liệu thử nghiệm-"));
  db = openDatabase(join(dir, "t.db"));
  migrate(db, coreMigrations(), { ownerOrder: ["core"], clock: { now: () => new Date() } });
  clock = new FakeClock(vn(18, 12));
  alerts = []; calls = []; jobs = []; settings = {}; classes = []; failNext = false;
  scheduler = make();
});
afterEach(async () => {
  await scheduler.stop();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("recurring jobs", () => {
  it("fires a Sunday 10:00 job at 03:00Z whatever the machine's zone, and not before", async () => {
    addJob({ id: "sun", schedule: () => ({ cron: "0 10 * * 0" }) });
    scheduler.start();
    await clock.set(new Date("2026-12-20T02:59:00Z"));
    expect(calls).toEqual([]);
    await clock.set(new Date("2026-12-20T03:00:00Z"));
    expect(calls).toEqual([{ scheduledFor: "2026-12-20T03:00:00.000Z", late: false }]);
    expect(scheduler.list()[0]).toMatchObject({ key: "hw:sun", lastStatus: "done", nextRunAt: new Date("2026-12-27T03:00:00Z") });
  });

  it("runs a missed job once, late, when the bot comes back inside the catch-up window", async () => {
    addJob();
    await clock.set(vn(SAT, 16));
    scheduler.start();
    await scheduler.stop(); // bot down
    await clock.set(vn(SAT, 17, 30));
    scheduler = make();
    scheduler.start();
    await clock.advance(0);
    expect(calls).toEqual([{ scheduledFor: vn(SAT, 17).toISOString(), late: true }]);
    expect(alerts).toEqual([]);
    expect(scheduler.list()[0]?.nextRunAt).toEqual(vn(SAT + 7, 17));
  });

  it("skips and reports a job missed beyond its window", async () => {
    addJob();
    await clock.set(vn(SAT, 16));
    scheduler.start();
    await scheduler.stop();
    await clock.set(vn(SAT + 1, 8));
    scheduler = make();
    scheduler.start();
    await clock.advance(0);
    expect(calls).toEqual([]);
    expect(scheduler.list()[0]).toMatchObject({ lastStatus: "skipped" });
    expect(alerts.map((a) => [a.level, a.key])).toEqual([["warn", "job-skipped:hw:post"]]);
  });

  it("says nothing about a repeating tick that was missed: the next one does the work", async () => {
    addJob({ id: "tick", schedule: () => ({ cron: "*/10 * * * *" }), catchUpMinutes: 2 });
    scheduler.start();
    await scheduler.stop();
    await clock.set(new Date(clock.now().getTime() + 9 * 3_600_000 + 5 * 60_000));
    scheduler = make();
    scheduler.start();
    await clock.advance(0);
    expect(scheduler.list()[0]).toMatchObject({ lastStatus: "skipped" });
    expect(alerts).toEqual([]);
  });

  it("runs only the latest of several missed occurrences", async () => {
    addJob({ id: "daily", schedule: () => ({ cron: "0 8 * * *" }), catchUpMinutes: 120 });
    scheduler.start();
    await scheduler.stop();
    await clock.set(vn(21, 9));
    scheduler = make();
    scheduler.start();
    await clock.advance(0);
    expect(calls).toEqual([{ scheduledFor: vn(21, 8).toISOString(), late: true }]);
  });

  it("re-runs a run that was interrupted, inside the window only", async () => {
    addJob({ id: "daily", schedule: () => ({ cron: "0 8 * * *" }), catchUpMinutes: 120 });
    scheduler.start();
    await clock.set(vn(19, 8, 0));
    await scheduler.stop();
    db.prepare("UPDATE jobs SET last_status = 'running', running_for = ? WHERE key = 'hw:daily'").run(vn(19, 8).toISOString());
    await clock.set(vn(19, 8, 30));
    scheduler = make();
    scheduler.start();
    await clock.advance(0);
    expect(calls.at(-1)).toEqual({ scheduledFor: vn(19, 8).toISOString(), late: true });

    const before = calls.length;
    await scheduler.stop();
    db.prepare("UPDATE jobs SET last_status = 'running', running_for = ? WHERE key = 'hw:daily'").run(vn(19, 8).toISOString());
    await clock.set(vn(19, 12));
    scheduler = make();
    scheduler.start();
    await clock.advance(0);
    expect(calls.length).toBe(before);
    expect(alerts.map((a) => a.key)).toEqual(["job-skipped:hw:daily"]);
  });

  it("a job of every few minutes shows that it runs, and one cut short is left to its next time", async () => {
    let finish = (): void => {};
    addJob({ id: "tick", schedule: () => ({ cron: "*/5 * * * *" }), catchUpMinutes: 1, run: () => new Promise((done) => (finish = done)) });
    scheduler.start();
    await clock.set(vn(18, 12, 5));
    expect(scheduler.list()[0]).toMatchObject({ lastStatus: "running", nextRunAt: vn(18, 12, 10) });
    expect(db.prepare("SELECT last_status AS state, running_for AS since FROM jobs").get()).toEqual({ state: null, since: null });
    finish();
    await clock.advance(0);
    expect(scheduler.list()[0]).toMatchObject({ lastStatus: "done", lastRunAt: vn(18, 12, 5) });
  });

  it("keeps one row per class and regenerates after a class override changes its time", async () => {
    classes = ["A1", "B2"];
    addJob({
      id: "remind", perClass: true,
      schedule: (s, classId) => ({ cron: (s as { cron?: string }).cron ?? (classId === "B2" ? "0 18 * * *" : "0 17 * * *") }),
    });
    scheduler.start();
    expect(scheduler.list().map((r) => [r.key, r.nextRunAt?.toISOString()])).toEqual([
      ["hw:remind:A1", vn(18, 17).toISOString()],
      ["hw:remind:B2", vn(18, 18).toISOString()],
    ]);
    settings["A1"] = { cron: "30 19 * * *" };
    scheduler.regenerate("hw");
    await clock.set(vn(18, 17, 5));
    expect(calls).toEqual([]);
    await clock.set(vn(18, 18, 5));
    expect(calls).toEqual([{ classId: "B2", scheduledFor: vn(18, 18).toISOString(), late: false }]);
    await clock.set(vn(18, 19, 31));
    expect(calls.map((c) => c.classId)).toEqual(["B2", "A1"]);
    classes = ["A1"];
    scheduler.regenerate("hw");
    expect(scheduler.list().map((r) => r.key)).toEqual(["hw:remind:A1"]);
  });

  it("runs a one-instant schedule once", async () => {
    addJob({ id: "once", schedule: () => ({ at: vn(18, 15) }) });
    scheduler.start();
    await clock.set(vn(18, 16));
    await clock.set(vn(19, 16));
    expect(calls).toHaveLength(1);
    expect(scheduler.list()[0]?.nextRunAt).toBeNull();
  });

  it("pauses a job after three failures in a row, and a success resets the count", async () => {
    addJob({ id: "daily", schedule: () => ({ cron: "0 8 * * *" }) });
    scheduler.start();
    failNext = true;
    await clock.set(vn(19, 8, 1));
    await clock.set(vn(20, 8, 1));
    expect(scheduler.list()[0]).toMatchObject({ consecutiveFailures: 2, lastStatus: "error", pausedReason: null });
    failNext = false;
    await clock.set(vn(21, 8, 1));
    expect(scheduler.list()[0]).toMatchObject({ consecutiveFailures: 0, lastStatus: "done" });
    failNext = true;
    await clock.set(vn(22, 8, 1));
    await clock.set(vn(23, 8, 1));
    expect(alerts).toEqual([]);
    await clock.set(vn(24, 8, 1));
    expect(scheduler.list()[0]?.pausedReason).toContain("3");
    expect(alerts.map((a) => [a.level, a.key])).toEqual([["warn", "job-paused:hw:daily"]]);
    const runs = calls.length;
    await clock.set(vn(26, 9));
    expect(calls.length).toBe(runs);
    failNext = false;
    scheduler.resume("hw:daily");
    expect(scheduler.list()[0]).toMatchObject({ pausedReason: null, consecutiveFailures: 0 });
    await clock.set(vn(27, 8, 1));
    expect(calls.length).toBe(runs + 1);
  });

  it("does not run a paused job at start, and pause survives a restart", async () => {
    addJob({ id: "daily", schedule: () => ({ cron: "0 8 * * *" }) });
    scheduler.start();
    scheduler.pause("hw:daily", "manual");
    await scheduler.stop();
    await clock.set(vn(19, 9));
    scheduler = make();
    scheduler.start();
    await clock.set(vn(20, 9));
    expect(calls).toEqual([]);
    expect(scheduler.list()[0]?.pausedReason).toBe("manual");
  });
});

describe("one-off timers", () => {
  it("fires at the time with the payload, then forgets it", async () => {
    const got: unknown[] = [];
    scheduler.registerHandler("h", (p) => Promise.resolve(void got.push(p)));
    scheduler.start();
    scheduler.once("k", vn(18, 13), "h", { n: 1 });
    await clock.set(vn(18, 12, 59));
    expect(got).toEqual([]);
    await clock.set(vn(18, 13));
    expect(got).toEqual([{ n: 1 }]);
    expect(db.prepare("SELECT COUNT(*) AS c FROM timers").get()).toEqual({ c: 0 });
  });

  it("can be cancelled and replaced by key", async () => {
    const got: unknown[] = [];
    scheduler.registerHandler("h", (p) => Promise.resolve(void got.push(p)));
    scheduler.start();
    scheduler.once("a", vn(18, 13), "h", "a");
    scheduler.once("b", vn(18, 13), "h", "b1");
    scheduler.once("b", vn(18, 14), "h", "b2");
    scheduler.cancel("a");
    await clock.set(vn(18, 15));
    expect(got).toEqual(["b2"]);
  });

  it("survives a restart and fires past-due timers on start", async () => {
    scheduler.start();
    scheduler.once("k", vn(18, 13), "h", { n: 2 });
    await scheduler.stop();
    await clock.set(vn(18, 14));
    const got: unknown[] = [];
    scheduler = make();
    scheduler.registerHandler("h", (p) => Promise.resolve(void got.push(p)));
    scheduler.start();
    await clock.advance(0);
    expect(got).toEqual([{ n: 2 }]);
  });

  it("keeps a timer whose handler is missing, warns once, and fires it when the handler registers", async () => {
    scheduler.start();
    scheduler.once("k", vn(18, 13), "later", "x");
    scheduler.once("k2", vn(18, 13, 1), "later", "y");
    await clock.set(vn(18, 14));
    expect(alerts.map((a) => [a.level, a.key])).toEqual([["warn", "timer-no-handler:later"]]);
    expect(db.prepare("SELECT COUNT(*) AS c FROM timers").get()).toEqual({ c: 2 });
    const got: unknown[] = [];
    scheduler.registerHandler("later", (p) => Promise.resolve(void got.push(p)));
    await clock.advance(0);
    expect(got.sort()).toEqual(["x", "y"]);
  });

  it("retries a failing handler later and gives up after three tries with an alert", async () => {
    let tries = 0;
    scheduler.registerHandler("h", () => { tries++; return Promise.reject(new Error("no")); });
    scheduler.start();
    scheduler.once("k", vn(18, 13), "h", null);
    await clock.set(vn(18, 14));
    expect(tries).toBe(3);
    expect(alerts.map((a) => a.key)).toEqual(["timer-failed:k"]);
    expect(db.prepare("SELECT COUNT(*) AS c FROM timers").get()).toEqual({ c: 0 });
  });
});

describe("handles and resync", () => {
  it("fires a past-due timer when its handler registers after start", async () => {
    scheduler.start();
    scheduler.once("k", vn(18, 11), "h", 1); // already past due
    await clock.advance(0);
    expect(alerts.map((a) => a.key)).toEqual(["timer-no-handler:h"]);
    const got: unknown[] = [];
    scheduler.registerHandler("h", (p) => Promise.resolve(void got.push(p)));
    await clock.advance(0);
    expect(got).toEqual([1]);
  });

  it("keeps a usable handle for the retry of a failing timer, so cancel stops it", async () => {
    let tries = 0;
    scheduler.registerHandler("h", () => { tries++; return Promise.reject(new Error("no")); });
    scheduler.start();
    scheduler.once("k", vn(18, 13), "h", null);
    await clock.set(vn(18, 13, 1));
    expect(tries).toBe(1);
    scheduler.cancel("k");
    await clock.set(vn(18, 14));
    expect(tries).toBe(1);
  });

  it("keeps ticking after one resync throws, and alerts once", async () => {
    const mc = new ManualClock(vn(SAT, 16).getTime());
    let failures = 2;
    const flaky = new Proxy(db, {
      get(target, prop) {
        if (prop === "prepare") {
          return (sql: string) => {
            if (sql.includes("next_run_at IS NOT NULL") && failures > 0) { failures--; throw new Error("disk"); }
            return target.prepare(sql);
          };
        }
        const v: unknown = Reflect.get(target, prop, target);
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    });
    addJob();
    scheduler = make({ db: flaky, clock: mc, resyncMs: 60_000 });
    scheduler.start();
    mc.t = vn(SAT, 17, 30).getTime();
    await mc.fireEarliest(); // first tick throws
    mc.timers = mc.timers.filter((x) => x.at > mc.t); // the job's own timer was lost in the sleep
    await mc.fireEarliest(); // second tick throws too, no second alert
    expect(calls).toEqual([]);
    expect(alerts.map((a) => a.key)).toEqual(["scheduler-resync-error"]);
    mc.timers = mc.timers.filter((x) => x.at > mc.t);
    await mc.fireEarliest(); // third tick works
    expect(calls).toEqual([{ scheduledFor: vn(SAT, 17).toISOString(), late: true }]);
  });

  it("after a clock jump, the periodic resync runs a job inside its window once, late", async () => {
    const mc = new ManualClock(vn(SAT, 16).getTime());
    addJob();
    scheduler = make({ clock: mc, resyncMs: 60_000 });
    scheduler.start();
    mc.t = vn(SAT, 17, 30).getTime();
    await mc.fireEarliest(); // the resync tick; the job's own timer never fired
    expect(calls).toEqual([{ scheduledFor: vn(SAT, 17).toISOString(), late: true }]);
    expect(scheduler.list()[0]?.nextRunAt).toEqual(vn(SAT + 7, 17));
  });

  it("after a clock jump past the window, the resync skips the job and alerts with Vietnam time", async () => {
    const mc = new ManualClock(vn(SAT, 16).getTime());
    addJob();
    scheduler = make({ clock: mc, resyncMs: 60_000 });
    scheduler.start();
    mc.t = vn(SAT + 1, 8).getTime();
    await mc.fireEarliest();
    expect(calls).toEqual([]);
    expect(alerts.map((a) => a.key)).toEqual(["job-skipped:hw:post"]);
    expect(alerts[0]?.detailVi).toContain("17:00 19/12");
  });

  it("after a clock jump, the resync fires a due one-off timer", async () => {
    const mc = new ManualClock(vn(SAT, 16).getTime());
    const got: unknown[] = [];
    scheduler = make({ clock: mc, resyncMs: 60_000 });
    scheduler.registerHandler("h", (p) => Promise.resolve(void got.push(p)));
    scheduler.start();
    scheduler.once("k", vn(SAT, 17), "h", "x");
    mc.t = vn(SAT, 17, 30).getTime();
    await mc.fireEarliest();
    expect(got).toEqual(["x"]);
  });
});

describe("rows and classes", () => {
  it("drops a class that is gone, but keeps a paused row inactive and revives it when the class returns", async () => {
    classes = ["A1", "B2"];
    addJob({ id: "remind", perClass: true, schedule: () => ({ cron: "0 17 * * *" }) });
    scheduler.start();
    scheduler.pause("hw:remind:A1", "manual");
    classes = ["B2"];
    scheduler.regenerate("hw");
    expect(scheduler.list().map((r) => [r.key, r.active, r.pausedReason])).toEqual([["hw:remind:A1", false, "manual"], ["hw:remind:B2", true, null]]);
    await clock.set(vn(18, 17, 1));
    expect(calls.map((c) => c.classId)).toEqual(["B2"]);
    classes = ["A1", "B2"];
    scheduler.regenerate("hw");
    expect(scheduler.list()[0]).toMatchObject({ active: true, pausedReason: "manual" });
  });

  it("drops a per-class row at run time when its class left the list without a regenerate", async () => {
    classes = ["A1"];
    addJob({ id: "remind", perClass: true, schedule: () => ({ cron: "0 17 * * *" }) });
    scheduler.start();
    classes = [];
    await clock.set(vn(18, 17, 1));
    expect(calls).toEqual([]);
    expect(scheduler.list()).toEqual([]);
  });

  it("recomputes the stored time at start when the settings changed while the bot was down", async () => {
    addJob({ id: "d", schedule: (s) => ({ cron: (s as { cron?: string }).cron ?? "0 17 * * *" }) });
    scheduler.start();
    await scheduler.stop();
    settings["cron"] = "0 20 * * *";
    scheduler = make();
    scheduler.start();
    expect(scheduler.list()[0]?.nextRunAt).toEqual(vn(18, 20));
  });

  it("raises an alert when a due job's feature is not loaded", async () => {
    addJob({ id: "daily", schedule: () => ({ cron: "0 8 * * *" }) });
    scheduler = make({ ctx: false });
    scheduler.start();
    await clock.set(vn(19, 8, 1));
    expect(calls).toEqual([]);
    expect(alerts.map((a) => [a.level, a.key])).toEqual([["warn", "job-no-feature:hw:daily"]]);
  });
});
