import { vnDate } from "@linglot/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { domainDb, type DomainDb } from "../../test/fixtures/domain-db.js";
import { addDays, sessionsBetween, SessionCalendar } from "./calendar.js";
import { ClassStore, type Slot } from "./classes.js";

const MON_20: Slot = { weekday: 1, start: "20:00", durationMin: 105 };

describe("sessionsBetween", () => {
  const twoWeeks = (breaks: { from: string; to: string }[] = []) =>
    sessionsBetween({ classId: "B2.2", slots: () => [MON_20], breaks, from: "2026-12-21", to: "2027-01-03" });

  it("gives one session per slot day with the Zoom handoff's id and Vietnam times", () => {
    const s = twoWeeks();
    expect(s.map((x) => x.id)).toEqual(["B2.2-2026-12-21-2000", "B2.2-2026-12-28-2000"]);
    expect(s[0]?.date).toBe("2026-12-21");
    expect(s[0]?.startAt).toEqual(vnDate(2026, 12, 21, 20, 0));
    expect(s[0]?.endAt).toEqual(vnDate(2026, 12, 21, 21, 45));
    expect(s.map((x) => x.inBreak)).toEqual([false, false]);
  });

  it("marks only the sessions inside a break", () => {
    expect(twoWeeks([{ from: "2026-12-24", to: "2026-12-31" }]).map((x) => x.inBreak)).toEqual([false, true]);
  });

  it("uses only the slots of each date's own weekday", () => {
    const s = sessionsBetween({ classId: "B2.2", slots: () => [MON_20, { weekday: 4, start: "19:30", durationMin: 90 }], breaks: [], from: "2026-12-21", to: "2026-12-27" });
    expect(s.map((x) => x.id)).toEqual(["B2.2-2026-12-21-2000", "B2.2-2026-12-24-1930"]);
  });

  // vitest.config.ts runs this file under TZ=UTC, Asia/Ho_Chi_Minh and America/New_York: the ids and
  // instants above must hold in every one of them.
});

describe("SessionCalendar", () => {
  let t: DomainDb;
  let classes: ClassStore;
  let cal: SessionCalendar;

  beforeEach(() => {
    t = domainDb(vnDate(2026, 12, 20, 10, 0));
    classes = new ClassStore({ db: t.db, clock: t.clock, directory: t.directory, emit: t.emit });
    cal = new SessionCalendar({ db: t.db, clock: t.clock, classes, emit: t.emit });
    classes.upsert("B2.2", { startDate: "2026-12-21" }, "bql-1");
    classes.setSlots("B2.2", [MON_20], "2026-12-21", "bql-1");
  });
  afterEach(() => t.close());

  const all = (o?: Parameters<SessionCalendar["list"]>[3]) => cal.list("B2.2", vnDate(2026, 12, 1), vnDate(2027, 3, 1), o);

  it("adds the sessions once; a second run adds nothing", () => {
    expect(cal.generate("B2.2", "2026-12-21", 14)).toEqual({ added: 2, superseded: 0 });
    expect(cal.generate("B2.2", "2026-12-21", 14)).toEqual({ added: 0, superseded: 0 });
    expect(all().map((s) => [s.id, s.status])).toEqual([
      ["B2.2-2026-12-21-2000", "planned"],
      ["B2.2-2026-12-28-2000", "planned"],
    ]);
    expect(t.emitted.filter((e) => e.name === "session.planned")).toHaveLength(2);
    const s = cal.get("B2.2-2026-12-21-2000");
    expect(s).toMatchObject({ classId: "B2.2", date: "2026-12-21", n: 1, cycle: 1, status: "planned" });
    expect(s?.startAt).toEqual(vnDate(2026, 12, 21, 20, 0));
    expect(s?.endAt).toEqual(vnDate(2026, 12, 21, 21, 45));
  });

  it("does not plan sessions inside a break", () => {
    classes.addBreak("B2.2", "2026-12-24", "2026-12-31", "Nghỉ lễ", "bql-1");
    expect(cal.generate("B2.2", "2026-12-21", 14)).toEqual({ added: 1, superseded: 0 });
    expect(all().map((s) => s.id)).toEqual(["B2.2-2026-12-21-2000"]);
  });

  it("cancels a planned session when a break is added over it, and the next session keeps counting", () => {
    cal.generate("B2.2", "2026-12-21", 21);
    classes.addBreak("B2.2", "2026-12-24", "2026-12-31", "Nghỉ lễ", "bql-1");
    cal.generate("B2.2", "2026-12-21", 21);
    expect(all().map((s) => [s.id, s.status, s.n ?? null])).toEqual([
      ["B2.2-2026-12-21-2000", "planned", 1],
      ["B2.2-2026-12-28-2000", "cancelled", null],
      ["B2.2-2027-01-04-2000", "planned", 2],
    ]);
    expect(cal.get("B2.2-2026-12-28-2000")?.cancelReason).toBe("Nghỉ lễ");
  });

  it("gives a day's lesson back with its number, whether a break or somebody's word had called it off", () => {
    cal.generate("B2.2", "2026-12-21", 21);
    classes.addBreak("B2.2", "2026-12-28", "2026-12-29", "Nghỉ lễ", "bql-1");
    cal.generate("B2.2", "2026-12-21", 21);
    expect(cal.calledOff("B2.2", "2026-12-28")).toBe(true);
    classes.endBreak("B2.2", "2026-12-28", "2026-12-29", "bql-1");
    expect(cal.giveBack("B2.2", "2026-12-28")).toBe(true);
    const asBefore = [["B2.2-2026-12-21-2000", "planned", 1], ["B2.2-2026-12-28-2000", "planned", 2], ["B2.2-2027-01-04-2000", "planned", 3]];
    expect(all().map((s) => [s.id, s.status, s.n ?? null])).toEqual(asBefore);
    expect(cal.giveBack("B2.2", "2026-12-28")).toBe(false);

    cal.cancel("B2.2-2026-12-28-2000", "GV ốm", "bql-1");
    cal.says("B2.2", { date: "2026-12-28", lessons: [], texts: [], reason: "GV ốm", by: "bql-1" });
    expect(cal.giveBack("B2.2", "2026-12-28")).toBe(true);
    expect(all().map((s) => [s.id, s.status, s.n ?? null])).toEqual(asBefore);
    expect(cal.calledOff("B2.2", "2026-12-28")).toBe(false);
  });

  it("knows a day called off before its lesson was in the calendar, and one whose lesson only moved away", () => {
    cal.says("B2.2", { date: "2027-02-01", lessons: [], texts: [], reason: "", by: "bql-1" });
    expect(cal.calledOff("B2.2", "2027-02-01")).toBe(true);
    cal.generate("B2.2", "2026-12-21", 14);
    cal.says("B2.2", { date: "2026-12-28", lessons: [], texts: [], reason: "học vào Thứ 3 29/12/2026", by: "bql-1" });
    cal.says("B2.2", { date: "2026-12-29", lessons: [{ start: "19:30" }], texts: [], reason: "", by: "bql-1" });
    expect([cal.calledOff("B2.2", "2026-12-28"), cal.calledOff("B2.2", "2026-12-29"), cal.calledOff("B2.2", "2026-12-30")]).toEqual([false, false, false]);
  });

  it("marks sessions of the old timetable superseded (rows kept) and plans the new ones", () => {
    cal.generate("B2.2", "2026-12-21", 21);
    classes.setSlots("B2.2", [{ weekday: 4, start: "19:30", durationMin: 90 }], "2026-12-31", "bql-1");
    expect(cal.generate("B2.2", "2026-12-21", 21)).toEqual({ added: 2, superseded: 1 });
    expect(all().map((s) => [s.id, s.status])).toEqual([
      ["B2.2-2026-12-21-2000", "planned"],
      ["B2.2-2026-12-28-2000", "planned"],
      ["B2.2-2026-12-31-1930", "planned"],
      ["B2.2-2027-01-04-2000", "superseded"],
      ["B2.2-2027-01-07-1930", "planned"],
    ]);
    expect(all({ status: ["planned"] }).map((s) => s.n)).toEqual([1, 2, 3, 4]);
  });

  it("never rewrites a session that has already started", () => {
    cal.generate("B2.2", "2026-12-21", 14);
    t.clock.set(vnDate(2026, 12, 21, 20, 30));
    classes.setSlots("B2.2", [{ weekday: 4, start: "19:30", durationMin: 90 }], "2026-12-21", "bql-1");
    expect(cal.generate("B2.2", "2026-12-21", 14).superseded).toBe(1);
    expect(cal.get("B2.2-2026-12-21-2000")?.status).toBe("planned");
    expect(cal.get("B2.2-2026-12-28-2000")?.status).toBe("superseded");
  });

  it("moves the end of a future planned session when only the duration changes, but not of a started one", () => {
    cal.generate("B2.2", "2026-12-21", 14);
    t.clock.set(vnDate(2026, 12, 21, 20, 30));
    classes.setSlots("B2.2", [{ weekday: 1, start: "20:00", durationMin: 90 }], "2026-12-21", "bql-1");
    expect(cal.generate("B2.2", "2026-12-21", 14)).toEqual({ added: 0, superseded: 0 });
    expect(cal.get("B2.2-2026-12-21-2000")?.endAt).toEqual(vnDate(2026, 12, 21, 21, 45));
    expect(cal.get("B2.2-2026-12-28-2000")).toMatchObject({ status: "planned", endAt: vnDate(2026, 12, 28, 21, 30) });
  });

  it("numbers sessions without the cancelled ones", () => {
    cal.generate("B2.2", "2026-12-21", 28);
    expect(all().map((s) => s.n)).toEqual([1, 2, 3, 4]);
    expect(cal.cancel("B2.2-2026-12-28-2000", "GV ốm", "bql-1")).toBe(true);
    expect(cal.cancel("B2.2-2026-12-28-2000", "GV ốm", "bql-1")).toBe(false);
    expect(all().map((s) => (s.status === "cancelled" ? "cancelled" : s.n))).toEqual([1, "cancelled", 2, 3]);
    expect(cal.get("B2.2-2026-12-28-2000")).toMatchObject({ status: "cancelled", cancelReason: "GV ốm" });
    expect(t.emitted.filter((e) => e.name === "session.cancelled").map((e) => e.payload)).toEqual([
      { sessionId: "B2.2-2026-12-28-2000", classId: "B2.2", reason: "GV ốm", by: "bql-1" },
    ]);
    // A later run does not bring the cancelled session back.
    cal.generate("B2.2", "2026-12-21", 28);
    expect(cal.get("B2.2-2026-12-28-2000")?.status).toBe("cancelled");
  });

  it("starts the count at the cycle offset and wraps at the cycle length", () => {
    classes.upsert("B2.2", { cycleOffset: 22 }, "bql-1");
    cal.generate("B2.2", "2026-12-21", 28);
    expect(all().map((s) => [s.n, s.cycle])).toEqual([
      [23, 1],
      [24, 1],
      [1, 2],
      [2, 2],
    ]);
  });

  it("does not count sessions before the class's start date", () => {
    classes.upsert("B2.2", { startDate: "2026-12-28" }, "bql-1");
    cal.generate("B2.2", "2026-12-21", 14);
    expect(all().map((s) => s.id)).toEqual(["B2.2-2026-12-28-2000"]);
    expect(all()[0]?.n).toBe(1);
  });

  it("plans nothing for a class that is not active, and supersedes its future sessions", () => {
    cal.generate("B2.2", "2026-12-21", 14);
    classes.upsert("B2.2", { status: "paused" }, "bql-1");
    expect(cal.generate("B2.2", "2026-12-21", 14)).toEqual({ added: 0, superseded: 2 });
    expect(cal.generate("B9.9", "2026-12-21", 14)).toEqual({ added: 0, superseded: 0 });
  });

  it("lists today's sessions of every class, and marks a session held", () => {
    classes.upsert("B1.7", { startDate: "2026-12-21" }, "bql-1");
    classes.setSlots("B1.7", [{ weekday: 1, start: "18:00", durationMin: 90 }], "2026-12-21", "bql-1");
    cal.generate("B2.2", "2026-12-21", 14);
    cal.generate("B1.7", "2026-12-21", 14);
    expect(cal.today(vnDate(2026, 12, 21, 6, 0)).map((s) => s.id)).toEqual(["B1.7-2026-12-21-1800", "B2.2-2026-12-21-2000"]);
    expect(cal.today(vnDate(2026, 12, 22, 6, 0))).toEqual([]);
    cal.markHeld("B2.2-2026-12-21-2000");
    expect(cal.get("B2.2-2026-12-21-2000")?.status).toBe("held");
    expect(cal.today(vnDate(2026, 12, 21, 23, 0)).map((s) => s.id)).toContain("B2.2-2026-12-21-2000");
  });

  it("keeps the time a Zoom link was first seen", () => {
    cal.generate("B2.2", "2026-12-21", 14);
    expect(cal.markZoomLink("B2.2-2026-12-21-2000", vnDate(2026, 12, 21, 19, 40))).toBe(true);
    expect(cal.markZoomLink("B2.2-2026-12-21-2000", vnDate(2026, 12, 21, 19, 50))).toBe(false);
    expect(cal.markZoomLink("B2.2-2026-12-21-0000", vnDate(2026, 12, 21, 19, 50))).toBe(false);
    expect(cal.get("B2.2-2026-12-21-2000")?.zoomLinkAt).toEqual(vnDate(2026, 12, 21, 19, 40));
  });

  it("records a lesson report once: the report row, its time, the recording link and the session held", () => {
    cal.generate("B2.2", "2026-12-21", 14);
    const id = "B2.2-2026-12-21-2000";
    const report = {
      msgId: "m-1",
      receivedAt: vnDate(2026, 12, 21, 22, 30),
      fields: { content: "Unit 5" },
      ratings: [{ name: "Phạm Minh Hiền", stars: 5 }],
      absentees: ["Trần Minh Khoa"],
      unparsed: ["abc"],
      recordingUrl: "https://zoom.us/rec/share/AbC",
    };
    expect(cal.recordReport(id, report)).toBe(true);
    expect(cal.recordReport(id, { ...report, msgId: "m-2" })).toBe(false);
    expect(cal.recordReport("B2.2-2026-12-21-0000", report)).toBe(false);
    const s = cal.get(id);
    expect([s?.status, s?.reportAt, s?.recordingUrl]).toEqual(["held", vnDate(2026, 12, 21, 22, 30), "https://zoom.us/rec/share/AbC"]);
    expect(cal.reportOf(id)).toEqual({ ...report, sessionId: id });
    expect(cal.reportOf("B2.2-2026-12-28-2000")).toBeUndefined();
  });

  it("lists by time window and status", () => {
    cal.generate("B2.2", "2026-12-21", 14);
    expect(cal.list("B2.2", vnDate(2026, 12, 22), vnDate(2027, 1, 1)).map((s) => s.id)).toEqual(["B2.2-2026-12-28-2000"]);
    cal.cancel("B2.2-2026-12-28-2000", "GV ốm", "bql-1");
    expect(cal.list("B2.2", vnDate(2026, 12, 1), vnDate(2027, 1, 1), { status: ["planned"] }).map((s) => s.id)).toEqual(["B2.2-2026-12-21-2000"]);
  });

  describe("applyPlan", () => {
    const week = (monday: string, day: string, lessons: { start: string; n?: number }[]) => ({ monday, days: [0, 1, 2, 3, 4, 5, 6].map((i) => ({ date: addDays(monday, i), lessons: addDays(monday, i) === day ? lessons : [] })) });
    const shown = () => all({ status: ["planned", "held"] }).map((s) => `${s.id} ${s.cycle}/${s.n}`);

    it("gives the week the plan's lessons and numbers, and the daily timetable run does not undo it", () => {
      cal.generate("B2.2", "2026-12-21", 14);
      cal.applyPlan("B2.2", week("2026-12-21", "2026-12-23", [{ start: "19:30", n: 23 }]));
      cal.applyPlan("B2.2", week("2026-12-28", "2026-12-28", [{ start: "20:00", n: 24 }]));
      cal.generate("B2.2", "2026-12-21", 28);
      expect(shown()).toEqual(["B2.2-2026-12-23-1930 1/23", "B2.2-2026-12-28-2000 1/24", "B2.2-2027-01-04-2000 2/1", "B2.2-2027-01-11-2000 2/2"]);
      expect(cal.get("B2.2-2026-12-23-1930")?.endAt).toEqual(vnDate(2026, 12, 23, 21, 15));
    });

    it("knows which numbers stand in the plan and which are counted on from them", () => {
      cal.generate("B2.2", "2026-12-21", 28);
      cal.applyPlan("B2.2", week("2026-12-21", "2026-12-23", [{ start: "19:30", n: 23 }]));
      cal.applyPlan("B2.2", week("2026-12-28", "2026-12-28", [{ start: "20:00" }]));
      expect(all({ status: ["planned"] }).slice(0, 3).map((s) => [s.date, s.n, cal.numberInPlan(s)])).toEqual([["2026-12-23", 23, true], ["2026-12-28", 24, false], ["2027-01-04", 1, false]]);
    });

    it("keeps a lesson a person called off, a break, and what already started", () => {
      cal.generate("B2.2", "2026-12-21", 14);
      cal.cancel("B2.2-2026-12-28-2000", "GV ốm", "bql-1");
      cal.applyPlan("B2.2", week("2026-12-28", "2026-12-28", [{ start: "20:00", n: 2 }]));
      expect(cal.get("B2.2-2026-12-28-2000")?.status).toBe("cancelled");
      t.clock.set(vnDate(2026, 12, 21, 21, 0));
      cal.applyPlan("B2.2", week("2026-12-21", "2026-12-24", [{ start: "20:00", n: 1 }]));
      expect(shown()).toEqual(["B2.2-2026-12-21-2000 1/1", "B2.2-2026-12-24-2000 1/1"].map((x, i) => (i === 1 ? x.replace("1/1", "2/1") : x)));
    });

    it("gives lessons to a class without a timetable", () => {
      classes.upsert("B1.9", {}, "bql-1");
      cal.applyPlan("B1.9", week("2026-12-21", "2026-12-22", [{ start: "20:00", n: 12 }]));
      expect(cal.list("B1.9", vnDate(2026, 12, 1), vnDate(2027, 1, 1)).map((s) => [s.id, s.n, s.endAt])).toEqual([["B1.9-2026-12-22-2000", 12, vnDate(2026, 12, 22, 21, 45)]]);
    });
  });
});
