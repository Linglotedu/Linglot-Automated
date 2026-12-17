import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { coreMigrations, EventBus, migrate, openDatabase, Scheduler, vnDate, type CoreEvents, type Db, type FeatureCtx, type JobDef } from "@linglot/core";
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

function make(): Scheduler {
  const bus = new EventBus<CoreEvents>();
  bus.on("alert.raised", (a) => void alerts.push(a));
  return new Scheduler({
    db, clock, bus,
    log: { info: () => {}, warn: () => {}, error: () => {} },
    jobs: () => jobs,
    ctxOf: () => ({}) as FeatureCtx,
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
