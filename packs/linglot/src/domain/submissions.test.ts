import { vnDate } from "@linglot/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { domainDb, type DomainDb } from "../../test/fixtures/domain-db.js";
import { StudentStore } from "../students.js";
import { SessionCalendar } from "./calendar.js";
import { ClaimStore } from "./claims.js";
import { ClassStore } from "./classes.js";
import { ImportStore } from "./imports.js";
import { ScoreStore } from "./scores.js";
import { missingFor, nextIsoWeek, openWeekAt, SubmissionStore, type NewSubmission } from "./submissions.js";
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
  it("is on time up to Saturday 23:59, late after it, and counts as not done from Sunday 20:00", () => {
    const onTime = subs.record(sub(new Date(vnDate(2026, 12, 26, 23, 59).getTime() + 59_000)));
    expect(onTime).toMatchObject({ isoWeek: WEEK, forWeek: WEEK, late: false });
    const lateSun = subs.record(sub(vnDate(2026, 12, 27, 0, 0)));
    expect(lateSun).toMatchObject({ isoWeek: WEEK, late: true });
    const evening = subs.record(sub(vnDate(2026, 12, 27, 19, 59)));
    expect(evening).toMatchObject({ isoWeek: WEEK, late: true });
    const afterClose = subs.record(sub(vnDate(2026, 12, 27, 20, 0)));
    expect(afterClose).toMatchObject({ isoWeek: WEEK, late: true, closed: true });
    expect(subs.forWeek("B2.2", WEEK).map((s) => s.id)).toEqual([onTime.id, lateSun.id, evening.id]);
    // It does not move to the next week either.
    expect(subs.forWeek("B2.2", "2026-W53")).toEqual([]);
    expect(subs.forWeek("B2.2", WEEK, { closed: true }).map((s) => s.id)).toContain(afterClose.id);
    // A GV who says it counts is right.
    subs.mark({ studentId: "st-minh", classId: "B2.2", isoWeek: WEEK, by: "gv-lan" });
    expect(subs.get(afterClose.id)?.closed).toBe(false);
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
    expect(s).toMatchObject({ late: false, closed: false, assignmentId: a, isoWeek: WEEK });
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
    expect(late).toMatchObject({ late: true, closed: true });
    subs.extend("st-minh", "a-k12", vnDate(2026, 12, 27, 23, 0), "gv-lan");
    expect(subs.get(late.id)).toMatchObject({ late: false, closed: false });
    expect(subs.record(sub(vnDate(2026, 12, 27, 22, 30), { assignmentId: "a-k12" }))).toMatchObject({ late: false, isoWeek: WEEK });
    expect(subs.record(sub(vnDate(2026, 12, 27, 23, 5), { assignmentId: "a-k12" }))).toMatchObject({ late: true, closed: true });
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

  it("a GV's word is kept beside a photo, once, and stays when the photo turns out to be other work", () => {
    const photo = subs.record(sub(vnDate(2026, 12, 22, 20, 0), { assignmentId: "a-k12" }));
    t.clock.set(vnDate(2026, 12, 28, 9, 0));
    const word = { studentId: "st-minh", classId: "B2.2", isoWeek: WEEK, assignmentId: "a-k12", by: "gv-lan" };
    expect([subs.mark(word).length, subs.mark(word).length]).toEqual([2, 2]);
    subs.reclassify(photo.id, { isoWeek: WEEK, classifiedBy: "ai", confidence: 1 });
    // It came when the photo came: on time.
    expect(subs.forWeek("B2.2", WEEK).filter((s) => s.assignmentId === "a-k12")).toMatchObject([{ classifiedBy: "person", receivedAt: photo.receivedAt, late: false, mediaIds: [] }]);
  });
});

describe("missingFor", () => {
  const CLASS = "B2.2";
  function world() {
    const o = { db: t.db, clock: t.clock, emit: t.emit };
    const weeks = new WeekStore(o);
    const pack = { weeks, submissions: subs, students: new StudentStore(t.db, t.clock), scores: new ScoreStore(o), claims: new ClaimStore(o), imports: new ImportStore(o), calendar: new SessionCalendar({ ...o, classes: new ClassStore({ ...o, directory: t.directory }) }) };
    const [an, hien] = pack.students.addMany(CLASS, [{ name: "Lê An", row: 1 }, { name: "Phạm Minh Hiền", row: 2 }]).map((s) => s.id) as [string, string];
    const add = (kind: "k12" | "workbook" | "notebook", day: number): string => weeks.addAssignment({ classId: CLASS, isoWeek: WEEK, kind, title: kind, dueAt: vnDate(2026, 12, day, 23, 59) });
    const work = { notebook: add("notebook", 22), k12: add("k12", 25), workbook: add("workbook", 26) };
    const kinds = (at: Date, studentId = an): { items: string[]; claimed: string[] } => {
      const m = missingFor(pack, CLASS, WEEK, at, { studentId })[0];
      return { items: m?.items.map((i) => i.assignment.kind) ?? [], claimed: m?.claimed.map((i) => i.assignment.kind) ?? [] };
    };
    return { pack, an, hien, work, kinds };
  }

  it("a student's word that was written down ends the asking, for work on paper too", () => {
    const { pack, an, hien, kinds } = world();
    const at = vnDate(2026, 12, 25, 21, 0);
    pack.claims.add({ studentId: an, classId: CLASS, isoWeek: WEEK, kind: "notebook", day: "2026-12-22", sourceMsgId: "said" });
    expect(kinds(at)).toEqual({ items: ["k12"], claimed: ["notebook"] });
    expect(kinds(at, hien)).toEqual({ items: ["notebook", "k12"], claimed: [] });
  });

  it("holds what is due by the day asked about, until work, a mark or the close settles it", () => {
    const { pack, an, hien, work, kinds } = world();
    expect(kinds(vnDate(2026, 12, 21, 20, 0)).items).toEqual([]);
    // Saturday's Workbook is not missing on Friday.
    expect(kinds(vnDate(2026, 12, 25, 21, 0)).items).toEqual(["notebook", "k12"]);
    subs.record(sub(vnDate(2026, 12, 27, 19, 59), { studentId: an, assignmentId: work.notebook }));
    subs.record(sub(vnDate(2026, 12, 27, 20, 0), { studentId: an, assignmentId: work.workbook }));
    expect(kinds(vnDate(2026, 12, 28, 9, 0)).items).toEqual(["k12", "workbook"]);
    // What Vinh marks of the late page changes nothing; a teacher's mark does.
    pack.scores.record({ classId: CLASS, isoWeek: WEEK, studentId: an, kind: "workbook", assignmentId: work.workbook, value: 9, source: "bot" });
    expect(kinds(vnDate(2026, 12, 28, 9, 0)).items).toEqual(["k12", "workbook"]);
    pack.scores.record({ classId: CLASS, isoWeek: WEEK, studentId: an, kind: "workbook", assignmentId: work.workbook, value: 9, source: "gv" });
    expect(kinds(vnDate(2026, 12, 28, 9, 0)).items).toEqual(["k12"]);
    expect(kinds(vnDate(2026, 12, 28, 9, 0), hien).items).toEqual(["notebook", "k12", "workbook"]);
  });

  it("where the class counts late work, what came after the close is not missing, and stays unmarked", () => {
    const { pack, an, work } = world();
    const counting = new SubmissionStore({ db: t.db, clock: t.clock, emit: t.emit, times: () => ({ saturdayDeadline: "23:59", weekClosesAt: "20:00", lateCounts: true }) });
    subs.record(sub(vnDate(2026, 12, 27, 20, 5), { studentId: an, assignmentId: work.workbook }));
    const [monday, of] = [vnDate(2026, 12, 28, 9, 0), { studentId: an }];
    expect(missingFor(pack, CLASS, WEEK, monday, of)[0]?.items.map((i) => i.assignment.kind)).toEqual(["notebook", "k12", "workbook"]);
    expect(missingFor({ ...pack, submissions: counting }, CLASS, WEEK, monday, of)[0]?.items.map((i) => i.assignment.kind)).toEqual(["notebook", "k12"]);
    expect(counting.forWeek(CLASS, WEEK, { closed: true })).toMatchObject([{ closed: true, counts: true, late: true }]);
  });

  it("a child who joined on Friday owes nothing that was due before", () => {
    const { pack, kinds } = world();
    t.clock.set(vnDate(2026, 12, 25, 9, 0));
    const [late] = pack.students.addMany(CLASS, [{ name: "Bùi Gia Bảo", row: 3 }]);
    expect(kinds(vnDate(2026, 12, 28, 9, 0), late?.id).items).toEqual(["k12", "workbook"]);
  });

  it("takes a child's word for site work until a whole list sent later does not show it", () => {
    const { pack, an, kinds } = world();
    const friday = vnDate(2026, 12, 25, 19, 40);
    pack.claims.add({ studentId: an, classId: CLASS, isoWeek: WEEK, kind: "k12", day: "2026-12-25", sourceMsgId: "m", at: friday });
    const late = vnDate(2026, 12, 25, 21, 0);
    expect(kinds(late)).toEqual({ items: ["notebook"], claimed: ["k12"] });
    const list = { classId: CLASS, isoWeek: WEEK, source: "k12" as const, by: "u", rows: 12, unplaced: [], late: 0, complete: true };
    pack.imports.record({ ...list, at: vnDate(2026, 12, 25, 19, 30) });
    expect(kinds(late).claimed).toEqual(["k12"]);
    pack.imports.record({ ...list, at: vnDate(2026, 12, 25, 20, 10) });
    expect(kinds(late)).toEqual({ items: ["notebook", "k12"], claimed: [] });
  });
});
