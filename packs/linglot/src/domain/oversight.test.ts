import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { domainDb, type DomainDb } from "../../test/fixtures/domain-db.js";
import { StudentStore, diffRoster } from "../students.js";
import { DEFAULT_THRESHOLDS } from "../matching.js";
import { Attendance } from "./attendance.js";
import { SessionCalendar } from "./calendar.js";
import { ClassStore } from "./classes.js";
import { Families } from "./families.js";
import { absentRule, fallingRule, FlagStore, missingWorkRule, sameAnswers } from "./flags.js";
import { LapseDecisions } from "./lapse-decisions.js";
import { LapseLog, lapseKindOf } from "./lapses.js";
import { NoteStore, audienceFor } from "./notes.js";
import { NoticeStore } from "./notices.js";
import { RotationStore } from "./rotation.js";
import { ScoreStore } from "./scores.js";
import { midtermOf, TestCycles } from "./tests.js";

/** Phase 4, Task 1: the oversight domain (flags, attendance, lapse decisions, notes, rotation, test cycles). Invented names. */

let t: DomainDb;
beforeEach(() => {
  // Monday 21/12/2026 20:00 Vietnam time.
  t = domainDb(new Date("2026-12-21T13:00:00Z"));
});
afterEach(() => t.close());

const CLASS = "B2.2";

function world() {
  const classes = new ClassStore({ db: t.db, clock: t.clock, directory: t.directory, emit: t.emit });
  const calendar = new SessionCalendar({ db: t.db, clock: t.clock, classes, emit: t.emit });
  const students = new StudentStore(t.db, t.clock, t.emit);
  const notices = new NoticeStore({ db: t.db, emit: t.emit });
  const scores = new ScoreStore({ db: t.db, clock: t.clock, emit: t.emit });
  const families = new Families({ db: t.db, clock: t.clock, directory: t.directory });
  classes.upsert(CLASS, { gvId: "gv-co-lan", startDate: "2026-11-03", cycleLength: 20 }, "test");
  // Tuesdays 20:00 from 03/11 (session 1) to April: session 7 is 15/12, 10 is 05/01/2027, 20 is 16/03/2027.
  classes.setSlots(CLASS, [{ weekday: 2, start: "20:00", durationMin: 90 }], "2026-11-01", "test");
  calendar.generate(CLASS, "2026-11-01", 160);
  return { classes, calendar, students, notices, scores, families };
}

const report = (w: ReturnType<typeof world>, date: string, absentees: string[]): void => {
  w.calendar.recordReport(`${CLASS}-${date}-2000`, { receivedAt: new Date(`${date}T15:00:00Z`), fields: {}, ratings: [], absentees, unparsed: [] });
};

describe("FlagStore", () => {
  it("raises one open flag per student and type; a second raise returns undefined until it is closed", () => {
    const flags = new FlagStore({ db: t.db, clock: t.clock, emit: t.emit });
    const ev = [{ date: "2026-12-15", vi: "vắng buổi 7 (15/12)", en: "absent from session 7 (15/12)" }];
    const f = flags.raise({ studentId: "st-minh", classId: CLASS, type: "absent", evidence: ev, rule: "Điều 12.2", shadow: false });
    expect(f).toMatchObject({ state: "open", type: "absent", evidence: ev, shadow: false });
    expect(flags.raise({ studentId: "st-minh", classId: CLASS, type: "absent", evidence: ev, rule: "Điều 12.2", shadow: false })).toBeUndefined();
    // Another type, and a shadow flag, are separate.
    expect(flags.raise({ studentId: "st-minh", classId: CLASS, type: "falling", evidence: ev, rule: "Điều 12.2", shadow: false })).toBeDefined();
    expect(flags.raise({ studentId: "st-minh", classId: CLASS, type: "absent", evidence: ev, rule: "Điều 12.2", shadow: true })).toBeDefined();
    expect(flags.open({ level: "B2" }).map((x) => x.type)).toEqual(["absent", "falling"]);
    expect(flags.open({ level: "B1" })).toEqual([]);
    expect(flags.open({ shadow: true })).toHaveLength(1);

    const id = (f as { id: string }).id;
    expect(flags.remind(id, "gv-co-lan").state).toBe("reminded");
    expect(flags.close(id, "gv-co-lan", "đã ổn").state).toBe("closed");
    expect(flags.close(id, "gv-co-lan", "lần hai").closeReason).toBe("đã ổn");
    expect(t.emitted.filter((e) => e.name === "flag.closed")).toHaveLength(1);
    expect(flags.lastClosedAt("st-minh", "absent", false)).toEqual(t.clock.now());
    expect(flags.raise({ studentId: "st-minh", classId: CLASS, type: "absent", evidence: ev, rule: "Điều 12.2", shadow: false })).toBeDefined();
  });

  it("the rules: two absences of four, two weeks missing, and a fall of three weeks", () => {
    expect(absentRule([{ date: "2026-12-08", n: 6, excused: false }], { min: 2, countExcused: true })).toBeUndefined();
    const two = absentRule(
      [
        { date: "2026-12-08", n: 6, excused: false },
        { date: "2026-12-15", n: 7, excused: true },
      ],
      { min: 2, countExcused: true },
    );
    expect(two?.map((e) => e.vi)).toEqual(["vắng buổi 6 (08/12)", "vắng buổi 7 (15/12) (gia đình đã báo)"]);
    expect(absentRule([{ date: "2026-12-08", excused: false }, { date: "2026-12-15", excused: true }], { min: 2, countExcused: false })).toBeUndefined();

    const wk = (isoWeek: string, monday: string, missing: string[], excluded = false) => ({ isoWeek, monday, missing: missing.map((m) => ({ vi: m, en: m })), excluded });
    expect(missingWorkRule([wk("2026-W50", "2026-12-07", ["Workbook"]), wk("2026-W51", "2026-12-14", ["K12"], true)], { min: 2 })).toBeUndefined();
    expect(missingWorkRule([wk("2026-W50", "2026-12-07", ["Workbook"]), wk("2026-W51", "2026-12-14", ["K12"])], { min: 2 })).toHaveLength(2);

    const series = (values: number[]) => values.map((value, i) => ({ isoWeek: `2026-W${49 + i}`, monday: `2026-12-0${1 + i}`, value, shown: String(value) }));
    const what = { vi: "Workbook", en: "Workbook" };
    expect(fallingRule(series([9, 8, 6.5]), { weeks: 3, minDrop: 1, what })).toHaveLength(3);
    expect(fallingRule(series([9, 8.5, 8.5]), { weeks: 3, minDrop: 1, what })).toBeUndefined();
    expect(fallingRule(series([9, 8.7, 8.5]), { weeks: 3, minDrop: 1, what })).toBeUndefined();
    expect(fallingRule(series([9, 8]), { weeks: 3, minDrop: 1, what })).toBeUndefined();
  });

  it("same answers: every common answer the same and wrong ones shared", () => {
    const page = (answers: string[], wrong: number[]) => answers.map((answer, i) => ({ exercise: "1", item: String(i + 1), answer, verdict: wrong.includes(i) ? ("wrong" as const) : ("right" as const) }));
    const a = page(["went", "saw", "goed", "eated", "ran", "flew", "swam", "sang"], [2, 3]);
    expect(sameAnswers(a, page(["went", "saw", "goed", "eated", "ran", "flew", "swam", "sang"], [2, 3]), { minItems: 8, minSameWrong: 2 })).toBe(true);
    expect(sameAnswers(a, page(["went", "saw", "went", "eated", "ran", "flew", "swam", "sang"], [3]), { minItems: 8, minSameWrong: 2 })).toBe(false);
    expect(sameAnswers(page(["went", "saw"], []), page(["went", "saw"], []), { minItems: 8, minSameWrong: 2 })).toBe(false);
  });
});

describe("Attendance", () => {
  it("counts sure absentee matches only, and a family's absence notice for that day makes it excused", () => {
    const w = world();
    const [minh, , an] = w.students.addMany(CLASS, [
      { name: "Đỗ Đức Minh", row: 1 },
      { name: "Trần Minh", row: 2 },
      { name: "Lê An", row: 3 },
    ]);
    report(w, "2026-12-01", ["Lê An"]);
    // Two students are "Minh": unsure, never an absence.
    report(w, "2026-12-08", ["Minh"]);
    report(w, "2026-12-15", ["An"]);
    // The evening before, An's mother said he would miss the lesson.
    w.notices.add({ kind: "absence", threadId: "g-pg-an", studentId: (an as { id: string }).id, classId: CLASS, text: "Mai cháu xin nghỉ ạ", at: new Date("2026-12-14T12:00:00Z") });
    const att = new Attendance({ db: t.db, clock: t.clock, calendar: w.calendar, students: w.students, notices: w.notices });
    expect(att.lastHeld(CLASS, 4).map((s) => s.date)).toEqual(["2026-12-01", "2026-12-08", "2026-12-15"]);
    expect(att.absences((an as { id: string }).id, 4)).toEqual([
      { sessionId: `${CLASS}-2026-12-01-2000`, date: "2026-12-01", n: 5, excused: false },
      { sessionId: `${CLASS}-2026-12-15-2000`, date: "2026-12-15", n: 7, excused: true },
    ]);
    expect(att.absences((minh as { id: string }).id, 4)).toEqual([]);
    // A person's correction wins over the report.
    att.record({ sessionId: `${CLASS}-2026-12-08-2000`, studentId: (minh as { id: string }).id, classId: CLASS, present: false, by: "gv-co-lan" });
    expect(att.absences((minh as { id: string }).id, 4).map((a) => a.date)).toEqual(["2026-12-08"]);
  });
});

describe("Lapse kinds and decisions", () => {
  it("reads the kind from the rule text of older facts", () => {
    expect(lapseKindOf("Điều 22: Gửi báo cáo muộn")).toBe("report-late");
    expect(lapseKindOf("Điều 22: Gửi báo cáo buổi học muộn; Điều 19 b")).toBe("report-late");
    expect(lapseKindOf("Điều 22: Gửi link Zoom muộn; Quy trình giáo viên 1")).toBe("zoom-link-late");
    expect(lapseKindOf("Điều 22: Vắng họp")).toBe("meeting");
    expect(lapseKindOf("Điều 19 b", "stats:B2.2:2026-W51")).toBe("stats-late");
    expect(lapseKindOf("Điều 19 b", "grading-review:B2.2:2026-W51")).toBe("grading-late");
    expect(lapseKindOf("Điều 19 b", "B2.2:2026-W52")).toBe("plan-late");
    expect(lapseKindOf("Điều 7.4: Chưa chấm bài theo lượt")).toBe("rotation-missed");
    expect(lapseKindOf("Điều 99")).toBe("other");
  });

  it("decides a fact once, lists by state and kind, and never lists a shadow fact", () => {
    const log = new LapseLog({ db: t.db, clock: t.clock, emit: t.emit });
    const dec = new LapseDecisions({ db: t.db, clock: t.clock, emit: t.emit });
    const base = { personId: "gv-co-lan", classId: CLASS, evidence: "x", coveredByBot: false, shadow: false };
    log.observe({ ...base, rule: "Điều 22: Gửi báo cáo buổi học muộn; Điều 19 b", subjectKey: "s1" });
    log.observe({ ...base, rule: "Điều 22: Gửi link Zoom muộn", subjectKey: "s2", kind: "zoom-link-late" });
    log.observe({ ...base, rule: "Điều 22: Gửi báo cáo buổi học muộn; Điều 19 b", subjectKey: "s3", shadow: true });
    const all = dec.list({ since: new Date(0) });
    expect(all.map((e) => [e.subjectKey, e.kind, e.state])).toEqual([
      ["s1", "report-late", "pending"],
      ["s2", "zoom-link-late", "pending"],
    ]);
    const shadowId = (t.db.prepare("SELECT id FROM p_linglot_lapses WHERE subject_key = 's3'").get() as { id: string }).id;
    expect(() => dec.decide(shadowId, "confirmed", "bql-co-ha")).toThrow();
    dec.decide((all[0] as { id: string }).id, "dismissed", "bql-co-ha", "mất điện");
    dec.decide((all[0] as { id: string }).id, "dismissed", "bql-co-ha", "mất điện");
    expect(t.emitted.filter((e) => e.name === "lapse.decided")).toHaveLength(1);
    expect(dec.list({ since: new Date(0), state: "dismissed" })[0]).toMatchObject({ subjectKey: "s1", reason: "mất điện", decidedBy: "bql-co-ha" });
    expect(dec.list({ since: new Date(0), kind: "report-late", state: "pending" })).toEqual([]);
  });
});

describe("NoteStore", () => {
  it("answers only in scope and audience, never after it expired or was forgotten; fee notes are staff-only", () => {
    const notes = new NoteStore({ db: t.db, clock: t.clock, emit: t.emit });
    const tet = notes.add({ text: "Khối B2 nghỉ Tết từ 25/1 đến 5/2", scope: { level: "B2" }, audience: "family", expiresAt: new Date("2027-02-05T17:00:00Z"), by: "bql-co-ha" });
    const fee = notes.add({ text: "Học phí kỳ sau đóng trước 10/1", scope: {}, audience: "family", by: "bql-co-ha" });
    expect(fee.audience).toBe("staff");
    expect(audienceFor("Lịch học bù thứ 6")).toBe("family");
    expect(notes.inScope({ classId: "B2.2", audience: "family" }).map((n) => n.id)).toEqual([tet.id]);
    expect(notes.inScope({ classId: "B1.7", audience: "family" })).toEqual([]);
    expect(notes.inScope({ classId: "B1.7", audience: "staff" }).map((n) => n.id)).toEqual([fee.id]);
    // After the end date the note is never used.
    expect(notes.inScope({ classId: "B2.2", audience: "family", at: new Date("2027-02-06T00:00:00Z") })).toEqual([]);
    expect(notes.forget(tet.id, "bql-co-ha")).toBe(true);
    expect(notes.forget(tet.id, "bql-co-ha")).toBe(false);
    expect(notes.inScope({ classId: "B2.2", audience: "family" })).toEqual([]);
    expect(() => notes.add({ text: "Cũ", scope: {}, audience: "family", expiresAt: new Date("2026-12-01T00:00:00Z"), by: "bql-co-ha" })).toThrow();
  });
});

describe("Students joining", () => {
  it("the first import emits no student.joined; a later addition and a leaver do", () => {
    const students = new StudentStore(t.db, t.clock, t.emit);
    students.apply(CLASS, diffRoster([], [{ name: "Lê An", row: 1 }, { name: "Đỗ Đức Minh", row: 2 }], DEFAULT_THRESHOLDS));
    expect(t.emitted.filter((e) => e.name === "student.joined")).toEqual([]);
    t.clock.set(new Date("2026-12-22T13:00:00Z"));
    students.apply(CLASS, diffRoster(students.list(CLASS), [{ name: "Lê An", row: 1 }, { name: "Vũ Bảo Ngọc", row: 3 }], DEFAULT_THRESHOLDS));
    expect(t.emitted.filter((e) => e.name === "student.joined")).toHaveLength(1);
    expect(t.emitted.filter((e) => e.name === "student.left")).toHaveLength(1);
  });
});

describe("RotationStore", () => {
  it("goes through every student before a repeat, puts a new student first and skips a paused one", () => {
    const w = world();
    const ids = w.students.addMany(CLASS, ["Lê An", "Đỗ Đức Minh", "Trần Thu Hà", "Vũ Hoàng Nam", "Phạm Minh Hiền"].map((name, i) => ({ name, row: i + 1 }))).map((s) => s.id);
    const rotation = new RotationStore({ db: t.db, clock: t.clock, students: w.students, families: w.families });
    const turn = (week: string): string => {
      const id = rotation.next(CLASS, week) as string;
      rotation.set(CLASS, week, id, "bot");
      return id;
    };
    const first = ["2026-W40", "2026-W41"].map(turn);
    // A new student joins: picked before the three who have not had a turn yet.
    t.clock.set(new Date("2026-12-22T13:00:00Z"));
    const [ngoc] = w.students.addMany(CLASS, [{ name: "Vũ Bảo Ngọc", row: 6 }]).map((s) => s.id);
    expect(turn("2026-W42")).toBe(ngoc);
    // Hà is paused: skipped this week.
    w.families.pause(ids[2] as string, new Date("2026-12-23T13:00:00Z"), "gv-co-lan", "ốm");
    const fourth = turn("2026-W43");
    expect(fourth).not.toBe(ids[2]);
    t.clock.set(new Date("2026-12-24T13:00:00Z"));
    const rest = ["2026-W44", "2026-W45"].map(turn);
    const round = [...first, ngoc, fourth, ...rest];
    expect(new Set(round).size).toBe(6);
    // Everyone had one turn: the next starts a new round.
    expect(round).toContain(turn("2026-W46"));
    expect(rotation.studentOf(CLASS, "2026-W42")).toBe(ngoc);
    expect(rotation.done(CLASS, "2026-W42", "gv-co-lan")).toBe(true);
    expect(rotation.done(CLASS, "2026-W42", "gv-co-lan")).toBe(false);
    expect(rotation.turnOf(CLASS, "2026-W42")?.doneBy).toBe("gv-co-lan");
  });
});

describe("TestCycles", () => {
  it("finds the midterm and the final from the calendar's numbers and counts test scores entered", () => {
    expect(midtermOf(26)).toBe(13);
    expect(midtermOf(20)).toBe(10);
    expect(midtermOf(20, 8)).toBe(8);
    const w = world();
    const [an] = w.students.addMany(CLASS, [{ name: "Lê An", row: 1 }, { name: "Đỗ Đức Minh", row: 2 }]).map((s) => s.id);
    const tests = new TestCycles({ db: t.db, clock: t.clock, classes: w.classes, calendar: w.calendar, scores: w.scores, students: w.students });
    // A cycle of 20: the midterm is session 10 (05/01/2027); cancelling that lesson moves it to the next one.
    const c = tests.forCycle(CLASS, 1);
    expect(c.midterm?.n).toBe(10);
    expect(c.final?.n).toBe(20);
    const before = c.midterm?.date;
    w.calendar.cancel(`${CLASS}-2027-01-05-2000`, "GV ốm", "test");
    const moved = tests.forCycle(CLASS, 1);
    expect(moved.midterm?.date).not.toBe(before);
    // Session 7 (15/12) taken as the midterm by the setting: one test score of two, with a comment.
    const m = tests.forCycle(CLASS, 1, { midtermAt: 7 });
    expect(m.midterm?.date).toBe("2026-12-15");
    w.scores.record({ classId: CLASS, isoWeek: "2026-W51", studentId: an as string, kind: "test", value: 8, remark: "Nghe tốt", source: "gv" });
    expect(tests.forCycle(CLASS, 1, { midtermAt: 7 }).midtermEntries).toMatchObject({ scores: 1, comments: 1 });
    expect(tests.close({ classId: CLASS, cycle: 1, students: 2, midtermScores: 1, finalScores: 0, comments: 1 })).toBe(true);
    expect(tests.close({ classId: CLASS, cycle: 1, students: 2, midtermScores: 2, finalScores: 2, comments: 2 })).toBe(false);
  });
});
