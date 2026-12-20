import { vnDate } from "@linglot/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { domainDb, type DomainDb } from "../../test/fixtures/domain-db.js";
import { nextIsoWeek, openWeekAt, SubmissionStore, type NewSubmission } from "./submissions.js";
import { WeekStore } from "./weeks.js";

let t: DomainDb;
let subs: SubmissionStore;

beforeEach(() => {
  t = domainDb(new Date("2026-12-22T03:00:00Z"));
  subs = new SubmissionStore({ db: t.db, clock: t.clock, emit: t.emit });
});
afterEach(() => t.close());

// 2026-W52: Monday 21/12 … Saturday 26/12, Sunday 27/12 (Vietnam time).
const WEEK = "2026-W52";
let n = 0;
const sub = (receivedAt: Date, o: Partial<NewSubmission> = {}): NewSubmission => ({
  studentId: "st-minh",
  classId: "B2.2",
  isoWeek: WEEK,
  mediaIds: ["m1"],
  receivedAt,
  sourceMsgId: `msg-${++n}`,
  classifiedBy: "rule",
  confidence: 0.9,
  ...o,
});

describe("week arithmetic", () => {
  it("steps to the next ISO week, across a 53-week year", () => {
    expect(nextIsoWeek("2026-W52")).toBe("2026-W53");
    expect(nextIsoWeek("2026-W53")).toBe("2027-W01");
  });

  it("opens the next week from Sunday 21:00", () => {
    const times = { saturdayDeadline: "23:59", weekClosesAt: "21:00" };
    expect(openWeekAt(vnDate(2026, 12, 27, 20, 59), times)).toBe(WEEK);
    expect(openWeekAt(vnDate(2026, 12, 27, 21, 0), times)).toBe("2026-W53");
  });
});

describe("SubmissionStore", () => {
  it("is on time up to Saturday 23:59, late after it, and counts in the next week from Sunday 20:00", () => {
    const onTime = subs.record(sub(new Date(vnDate(2026, 12, 26, 23, 59).getTime() + 59_000)));
    expect(onTime).toMatchObject({ isoWeek: WEEK, forWeek: WEEK, late: false });
    const lateSun = subs.record(sub(vnDate(2026, 12, 27, 0, 0)));
    expect(lateSun).toMatchObject({ isoWeek: WEEK, late: true });
    const evening = subs.record(sub(vnDate(2026, 12, 27, 19, 59)));
    expect(evening).toMatchObject({ isoWeek: WEEK, late: true });
    const afterClose = subs.record(sub(vnDate(2026, 12, 27, 20, 0)));
    expect(afterClose).toMatchObject({ isoWeek: "2026-W53", forWeek: WEEK, late: true });
    expect(subs.forWeek("B2.2", WEEK).map((s) => s.id)).toEqual([onTime.id, lateSun.id, evening.id]);
    expect(subs.forWeek("B2.2", "2026-W53").map((s) => s.id)).toEqual([afterClose.id]);
  });

  it("follows the class's own deadline", () => {
    const early = new SubmissionStore({ db: t.db, clock: t.clock, emit: t.emit, times: () => ({ saturdayDeadline: "21:00", weekClosesAt: "21:00" }) });
    expect(early.record(sub(vnDate(2026, 12, 26, 21, 30))).late).toBe(true);
  });

  it("uses the assignment's due time when it is later than the week's Saturday", () => {
    const weeks = new WeekStore({ db: t.db, clock: t.clock, emit: t.emit });
    // A Thursday session's homework is due the following week's Saturday.
    const a = weeks.addAssignment({ classId: "B2.2", isoWeek: WEEK, kind: "workbook", title: "Workbook 12", dueAt: vnDate(2027, 1, 2, 23, 59) });
    const s = subs.record(sub(vnDate(2026, 12, 29, 10, 0), { assignmentId: a }));
    expect(s).toMatchObject({ late: false, assignmentId: a, isoWeek: "2026-W53", forWeek: WEEK });
  });

  it("records a source message once and emits once", () => {
    const first = subs.record(sub(vnDate(2026, 12, 23, 19, 0), { sourceMsgId: "same" }));
    const again = subs.record(sub(vnDate(2026, 12, 23, 19, 1), { sourceMsgId: "same", mediaIds: ["m9"] }));
    expect(again).toEqual(first);
    expect(t.emitted.filter((e) => e.name === "submission.recorded")).toEqual([
      { name: "submission.recorded", payload: { id: first.id, studentId: "st-minh", classId: "B2.2", isoWeek: WEEK, late: false, classifiedBy: "rule" } },
    ]);
  });

  it("adds the pages of a burst to one submission and finds the student's latest", () => {
    const s = subs.record(sub(vnDate(2026, 12, 23, 19, 0)));
    expect(subs.latestOf("st-minh", vnDate(2026, 12, 23, 18, 58))?.id).toBe(s.id);
    expect(subs.latestOf("st-minh", vnDate(2026, 12, 23, 19, 1))).toBeUndefined();
    expect(subs.addMedia(s.id, ["m2", "m1", "m3"]).mediaIds).toEqual(["m1", "m2", "m3"]);
    expect(subs.get(s.id)?.mediaIds).toEqual(["m1", "m2", "m3"]);
  });

  it("an extension covers later work, also work already recorded as late", () => {
    const late = subs.record(sub(vnDate(2026, 12, 27, 22, 0), { assignmentId: "a-k12" }));
    expect(late).toMatchObject({ late: true, isoWeek: "2026-W53" });
    subs.extend("st-minh", "a-k12", vnDate(2026, 12, 27, 23, 0), "gv-lan");
    expect(subs.get(late.id)).toMatchObject({ late: false, isoWeek: WEEK });
    expect(subs.record(sub(vnDate(2026, 12, 27, 22, 30), { assignmentId: "a-k12" }))).toMatchObject({ late: false, isoWeek: WEEK });
    expect(subs.record(sub(vnDate(2026, 12, 27, 23, 5), { assignmentId: "a-k12" }))).toMatchObject({ late: true, isoWeek: "2026-W53" });
    expect(subs.extensionOf("st-minh", "a-k12")).toEqual({ dueAt: vnDate(2026, 12, 27, 23, 0), by: "gv-lan" });
  });

  it("a GV's mark adds one person submission when none exists, and counts late work on time", () => {
    t.clock.set(vnDate(2026, 12, 28, 9, 0));
    const marked = subs.mark({ studentId: "st-an", classId: "B2.2", isoWeek: WEEK, by: "gv-lan" });
    expect(marked).toHaveLength(1);
    expect(marked[0]).toMatchObject({ classifiedBy: "person", confidence: 1, forWeek: WEEK, mediaIds: [] });
    expect(subs.mark({ studentId: "st-an", classId: "B2.2", isoWeek: WEEK, by: "gv-lan" })).toHaveLength(1);

    const late = subs.record(sub(vnDate(2026, 12, 27, 10, 0)));
    const onTime = subs.mark({ studentId: "st-minh", classId: "B2.2", isoWeek: WEEK, onTime: true, by: "gv-lan" });
    expect(onTime).toEqual([{ ...late, late: false, onTimeBy: "gv-lan" }]);
  });
});
