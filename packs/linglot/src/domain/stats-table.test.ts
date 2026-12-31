import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { vnDate } from "@linglot/core";
import { domainDb, type DomainDb } from "../../test/fixtures/domain-db.js";
import { SessionCalendar } from "./calendar.js";
import { ClaimStore } from "./claims.js";
import { ClassStore } from "./classes.js";
import { Families } from "./families.js";
import { ImportStore } from "./imports.js";
import { ScoreStore, type Score } from "./scores.js";
import { bestOf, blanksOf, buildTable, changesOf, childOf, completeCount, readWritten, stillFrom, type FileWeek, type StatKind, type StatsTable } from "./stats-table.js";
import { missingFor, SubmissionStore } from "./submissions.js";
import { modelOf } from "../stats.js";
import { StudentStore } from "../students.js";
import { WeekStore, type AssignmentKind } from "./weeks.js";

/** The week's table (BS-1 §10): what people write in a cell, what is blank and whose it is, and praise from the figures. */

const read = (kind: StatKind, raw: string, codes = false) => {
  const w = readWritten(kind, raw, { codes });
  return w && [w.state, w.text];
};

describe("what people write in the statistics tab", () => {
  it("marks, with a comma or a dot, with notes, and one the sheet turned into a date", () => {
    expect(read("workbook", "8,6")).toEqual(["mark", "8,6"]);
    expect(read("workbook", "8.52")).toEqual(["mark", "8,52"]);
    expect(read("workbook", "7/5")).toEqual(["mark", "7,5"]);
    // 7 May as the sheet's serial number, the way an unformatted read gives it.
    expect(read("workbook", String((Date.UTC(2026, 4, 7) - Date.UTC(1899, 11, 30)) / 86_400_000))).toEqual(["mark", "7,5"]);
    expect(read("summary", "6.5 (nộp bù)")).toEqual(["mark", "6,5"]);
    expect(read("workbook", "5 (thiếu phần đọc)")).toEqual(["mark", "5"]);
    expect(read("workbook", "8/10")).toEqual(["mark", "8"]);
  });

  it("writing marked out of 100: shown as written, counted out of 10", () => {
    expect(readWritten("summary", "80")).toMatchObject({ state: "mark", text: "80", value: 8, share: 0.8 });
    expect(readWritten("summary", "85/100")).toMatchObject({ state: "mark", text: "85", value: 8.5 });
    expect(readWritten("summary", "92.5")).toMatchObject({ state: "mark", text: "92,5", value: 9.25 });
    expect(read("workbook", "80")).toEqual(["text", "–"]);
    expect(readWritten("summary", "100")).toMatchObject({ state: "mark", text: "100", value: 10 });
    for (const raw of ["12", "120", "800"]) expect(read("summary", raw), raw).toEqual(["text", "–"]);
  });

  it("Shadowing as a number, a percentage or a formatted cell", () => {
    for (const raw of ["95", "95%", "0.95", "95/100"]) expect(read("shadowing", raw), raw).toEqual(["mark", "95%"]);
    expect(read("shadowing", "120")).toEqual(["text", "–"]);
  });

  it("TAK12 as a level, as right answers, and with work still missing", () => {
    expect(read("k12", "rất tốt")).toEqual(["mark", "Rất tốt"]);
    expect(read("k12", "15/20")).toEqual(["mark", "Tốt"]);
    expect(readWritten("k12", "Tốt, thiếu 1 bài")).toMatchObject({ state: "mark", text: "Tốt, thiếu 1 bài", lacks: 1 });
    for (const raw of ["Hoàn thành", "đã hoàn thành"]) expect(read("k12", raw), raw).toEqual(["mark", "Hoàn thành"]);
    expect(read("k12", "chưa hoàn thành")).toEqual(["partial", "Thiếu"]);
    // In this column the words always speak of the student, also in the newer template.
    expect(read("k12", "Chưa làm", true)).toEqual(["missing", "Chưa làm"]);
  });

  it("the books, and the words of the older files", () => {
    for (const raw of ["Đầy đủ", "Done", "đã làm", "Đã nộp", "vở ghi"]) expect(read("notebook", raw), raw).toEqual(["done", "Đã nộp"]);
    for (const raw of ["Not", "Chưa nộp", "Nợ"]) expect(read("notebook", raw), raw).toEqual(["missing", "Chưa nộp"]);
    expect(read("notebook", "Thiếu")).toEqual(["partial", "Thiếu"]);
    expect(read("workbook", "Đã làm đầy đủ")).toEqual(["done", "Đã nộp"]);
    // Words that are no state never reach the class: "–", and the teachers see them as written.
    for (const raw of ["delay", "lười, nợ phí", "11"]) expect(readWritten("workbook", raw), raw).toMatchObject({ state: "text", text: "–", hidden: true, raw });
  });

  it("the codes of the newer template: “Chưa làm” is the teacher's own blank there, which says nothing of a Workbook", () => {
    expect(readWritten("summary", "Chưa làm", { codes: true })).toMatchObject({ state: "handed", text: "", owner: "teacher" });
    expect(readWritten("workbook", "Chưa làm", { codes: true })).toBeUndefined();
    expect(read("workbook", "Chưa làm")).toEqual(["missing", "Chưa nộp"]);
    expect(read("workbook", "Miễn")).toEqual(["excused", "Miễn"]);
    expect(read("summary", "Chưa đủ", true)).toEqual(["partial", "Thiếu"]);
  });

  it("a word about AI never reaches the class", () => {
    for (const raw of ["AI", "Không đạt yêu cầu (AI)", "nghi dùng ChatGPT"]) expect(readWritten("summary", raw), raw).toMatchObject({ text: "–", hidden: true });
    expect(read("summary", "6 (nghi AI)")).toEqual(["mark", "6"]);
  });
});

const CLASS = "B1.9";
const WEEK = "2026-W51";
const MONDAY = vnDate(2026, 12, 21, 9, 0);
const ALL = {};

let d: DomainDb;
beforeEach(() => void (d = domainDb(vnDate(2026, 12, 14, 8, 0))));
afterEach(() => d.close());

function world() {
  const o = { db: d.db, clock: d.clock, emit: d.emit };
  const classes = new ClassStore({ ...o, directory: d.directory });
  classes.upsert(CLASS, { startDate: "2026-09-07" }, "test");
  const p = {
    weeks: new WeekStore(o), students: new StudentStore(d.db, d.clock, d.emit), submissions: new SubmissionStore(o), scores: new ScoreStore(o), claims: new ClaimStore(o),
    imports: new ImportStore(o), families: new Families({ db: d.db, clock: d.clock, directory: d.directory }), calendar: new SessionCalendar({ ...o, classes }),
    handMarked: { holds: (_class: string, _week: string, studentId: string) => byHand.has(studentId) },
  };
  /** The students whose Workbook the teacher marks by hand this week. */
  const byHand = new Set<string>();
  const [an, ha, minh] = p.students.addMany(CLASS, [{ name: "Lê An", row: 1 }, { name: "Trần Thu Hà", row: 2 }, { name: "Đỗ Đức Minh", row: 3 }]).map((s) => s.id) as [string, string, string];
  const set = (kind: AssignmentKind, day: number): string => p.weeks.addAssignment({ classId: CLASS, isoWeek: WEEK, kind, title: `${kind} ${day}`, dueAt: vnDate(2026, 12, day, 23, 59) });
  const mark = (studentId: string, kind: AssignmentKind, s: Partial<Score>): void => p.scores.record({ classId: CLASS, isoWeek: WEEK, studentId, kind, source: "bot", returnedAt: vnDate(2026, 12, 17, 21, 0), ...s });
  const hand = (studentId: string, assignmentId: string, at = vnDate(2026, 12, 17, 20, 0)): void =>
    void p.submissions.record({ studentId, classId: CLASS, isoWeek: WEEK, assignmentId, mediaIds: ["m"], receivedAt: at, sourceMsgId: `${studentId}-${assignmentId}-${at.getTime()}`, classifiedBy: "rule", confidence: 0.9 });
  const table = (o2: { final?: boolean; now?: Date; file?: FileWeek } = {}): StatsTable => buildTable(p, CLASS, WEEK, o2.now ?? MONDAY, { final: o2.final ?? true, kinds: ALL, file: o2.file }) as StatsTable;
  const row = (t: StatsTable, id: string): string[] => t.rows.find((r) => r.studentId === id)?.cells.map((c) => c.text) ?? [];
  return { p, an, ha, minh, byHand, set, mark, hand, table, row };
}

describe("the week's table", () => {
  it("columns come from the plan, in the fixed order; only what was set is counted", () => {
    const w = world();
    w.set("notebook", 15);
    w.set("workbook", 17);
    w.set("supplementary", 18);
    expect(w.table().columns).toEqual(["workbook", "notebook"]);
    w.mark(w.an, "k12", { correct: 18, assigned: 20, source: "import" });
    expect(w.table().columns).toEqual(["workbook", "k12", "notebook"]);
  });

  it("missing is said as missing, unknown stays blank with whose it is, and nothing is ever zero", () => {
    const w = world();
    const wb = w.set("workbook", 17);
    const k12 = w.set("k12", 18);
    w.set("shadowing", 16);
    w.mark(w.an, "workbook", { assignmentId: wb, value: 8.6 });
    w.mark(w.an, "k12", { assignmentId: k12, correct: 14, assigned: 20, source: "screenshot" });
    w.hand(w.ha, wb);
    const t = w.table();
    // No list of the web page was sent: who did Shadowing is not known for anybody.
    expect(t.columns).toEqual(["workbook", "shadowing", "k12"]);
    expect(w.row(t, w.an)).toEqual(["8,6", "", "Khá"]);
    expect(w.row(t, w.ha)).toEqual(["Đã nộp", "", ""]);
    expect(w.row(t, w.minh)).toEqual(["Chưa nộp", "", ""]);
    expect(blanksOf(t)).toEqual({ teacher: [], k12: true, web: true });
    // On the picture and in the Word file an empty cell says why it is empty.
    const drawn = modelOf(t, { title: "B1.9" }).rows.map((r) => r.map((c) => (typeof c === "string" ? c : c.text)));
    expect(drawn.map((r) => r.slice(1))).toEqual(expect.arrayContaining([["8,6", "Chưa có điểm", "Khá"], ["Đã nộp", "Chưa có điểm", "Chưa có điểm"], ["Chưa nộp", "Chưa có điểm", "Chưa có điểm"]]));

    // Once K12's whole list is in, a name that is not on it did nothing.
    w.p.imports.record({ classId: CLASS, isoWeek: WEEK, source: "k12", by: "x", rows: 1, unplaced: [], late: 0, complete: true, at: vnDate(2026, 12, 20, 20, 10) });
    expect(w.row(w.table(), w.minh)).toEqual(["Chưa nộp", "", "Chưa làm"]);
  });

  it("a page of the web shows one kind of work: the whole list of Shadowing says nothing of the writing", () => {
    const w = world();
    w.set("summary", 16);
    w.set("shadowing", 17);
    w.p.claims.add({ studentId: w.minh, classId: CLASS, isoWeek: WEEK, kind: "summary", day: "2026-12-16", sourceMsgId: "c1", at: vnDate(2026, 12, 16, 20, 0) });
    w.mark(w.an, "shadowing", { value: 90, source: "import" });
    w.p.imports.record({ classId: CLASS, isoWeek: WEEK, source: "web", by: "x", rows: 3, unplaced: [], late: 0, complete: true, at: vnDate(2026, 12, 21, 5, 40) });
    const rows = (t: StatsTable): string[][] => [w.an, w.ha, w.minh].map((id) => w.row(t, id));
    expect(w.table().columns).toEqual(["summary", "shadowing"]);
    expect(rows(w.table())).toEqual([["", "90%"], ["", "Chưa nộp"], ["", "Chưa nộp"]]);
    expect(stillFrom(w.table(), "web").vi).toBe("điểm Bài viết trên web LINGLOT");
    // The child's own word for the writing stands until a list of the writing comes.
    const claimed = (): string[] => missingFor(w.p, CLASS, WEEK, MONDAY).find((m) => m.studentId === w.minh)?.claimed.map((i) => i.assignment.kind) ?? [];
    expect(claimed()).toEqual(["summary"]);
    w.mark(w.an, "summary", { value: 8, source: "import" });
    expect(rows(w.table()).map((r) => r[0])).toEqual(["8", "Chưa nộp", "Đã nộp"]);
    expect(claimed()).toEqual([]);
  });

  it("a site's list counts for each child on it, also while others of the class are not on it", () => {
    const w = world();
    w.set("shadowing", 17);
    w.mark(w.an, "shadowing", { value: 90, source: "import" });
    const list = { classId: CLASS, isoWeek: WEEK, source: "web" as const, by: "x", rows: 2, unplaced: ["Hồ Lạ"], late: 0, complete: false, at: vnDate(2026, 12, 21, 5, 40) };
    w.p.imports.record({ ...list, none: { shadowing: [w.ha] } });
    expect([w.an, w.ha, w.minh].map((id) => w.row(w.table(), id))).toEqual([["90%"], ["Chưa nộp"], [""]]);
    // A later list that says nothing new of them keeps it.
    w.p.imports.record(list);
    expect(w.row(w.table(), w.ha)).toEqual(["Chưa nộp"]);
  });

  it("what is still to come is said with whose it is; no names where it is everybody's, a number when they are many", () => {
    const w = world();
    const wb = w.set("workbook", 17);
    const writing = w.set("summary", 18);
    const k12 = w.set("k12", 18);
    for (const id of [w.an, w.ha, w.minh]) w.hand(id, writing);
    w.mark(w.an, "workbook", { assignmentId: wb, value: 8.6 });
    w.mark(w.an, "k12", { assignmentId: k12, correct: 14, assigned: 20, source: "screenshot" });
    w.hand(w.ha, wb);
    const names = Object.fromEntries(w.table().rows.map((r) => [r.studentId, r.name]));
    expect(stillFrom(w.table(), "k12").vi).toBe(`TAK12 trên K12 của ${names[w.ha]} và ${names[w.minh]}`);
    expect(stillFrom(w.table(), "teacher").vi).toBe("");
    w.byHand.add(w.ha);
    expect(stillFrom(w.table(), "teacher")).toEqual({ vi: `bài Workbook của ${names[w.ha]}`, en: `Workbook of ${names[w.ha]}` });
    const cell = (owner: "teacher" | undefined) => ({ text: "", state: "waiting" as const, ...(owner ? { owner } : {}) });
    const of = (n: number, all: number): string => stillFrom({ columns: ["writing_fix", "notebook"], rows: Array.from({ length: all }, (_, i) => ({ studentId: `${i}`, name: `Bạn ${i}`, cells: [cell(i < n ? "teacher" : undefined), cell(undefined)] })) } as never, "teacher").vi;
    expect([of(2, 9), of(6, 9), of(9, 9), of(0, 9)]).toEqual(["vở chữa bài viết của Bạn 0 và Bạn 1", "vở chữa bài viết của 6 bạn", "vở chữa bài viết", ""]);
  });

  it("a picture of TAK12 without a mark is work done; a class that is not among the week's K12 lists goes by its pictures alone", () => {
    const w = world();
    const k12 = w.set("k12", 17);
    w.hand(w.an, k12);
    w.p.claims.add({ studentId: w.ha, classId: CLASS, isoWeek: WEEK, kind: "k12", day: "2026-12-18", sourceMsgId: "m-claim", at: vnDate(2026, 12, 18, 21, 0) });
    const cells = (o: Parameters<typeof w.table>[0] = {}): string[] => [w.an, w.ha, w.minh].flatMap((id) => w.row(w.table(o), id));
    // No list of any class yet: it may still come.
    expect([cells(), blanksOf(w.table()).k12]).toEqual([["Hoàn thành", "", ""], true]);
    const list = { isoWeek: WEEK, source: "k12" as const, by: "x", rows: 1, unplaced: [], late: 0, at: vnDate(2026, 12, 20, 20, 10) };
    w.p.imports.record({ ...list, classId: "B1.8", complete: true });
    expect([cells(), blanksOf(w.table()).k12]).toEqual([["Hoàn thành", "Đã nộp", "Chưa làm"], false]);
    // Friday's table goes out without a teacher's yes, and the other lists may still be on their way.
    expect(cells({ final: false, now: vnDate(2026, 12, 18, 20, 30) })).toEqual(["Hoàn thành", "", ""]);
    // Its own list counts as soon as there is one, and then a part of it says nothing about the others.
    w.p.imports.record({ ...list, classId: CLASS, complete: false });
    expect([cells(), blanksOf(w.table()).k12]).toEqual([["Hoàn thành", "", ""], true]);
  });

  it("two TAK12 papers: judged together, and one missing is said beside the level", () => {
    const w = world();
    const a = w.set("k12", 16);
    const b = w.set("k12", 18);
    w.p.imports.record({ classId: CLASS, isoWeek: WEEK, source: "k12", by: "x", rows: 3, unplaced: [], late: 0, complete: true, at: vnDate(2026, 12, 20, 20, 10) });
    w.mark(w.an, "k12", { assignmentId: a, correct: 15, assigned: 20, source: "import" });
    w.mark(w.ha, "k12", { assignmentId: a, correct: 20, assigned: 20, source: "import" });
    w.mark(w.ha, "k12", { assignmentId: b, correct: 10, assigned: 20, source: "import" });
    const t = w.table();
    expect(w.row(t, w.an)).toEqual(["Tốt, thiếu 1 bài"]);
    expect(w.row(t, w.ha)).toEqual(["Tốt"]);
    expect(w.row(t, w.minh)).toEqual(["Chưa làm"]);
  });

  it("K12's count of exercises: all done, or how many are missing; what a colleague says was done counts, whatever the list shows", () => {
    const w = world();
    const k12 = w.set("k12", 18);
    w.mark(w.an, "k12", { assignmentId: k12, level: "Hoàn thành", source: "import" });
    w.mark(w.ha, "k12", { assignmentId: k12, remark: "thiếu 2 bài", source: "import" });
    const cells = (): string[] => [w.an, w.ha, w.minh].flatMap((id) => w.row(w.table(), id));
    const missing = (): string[] => missingFor(w.p, CLASS, WEEK, MONDAY).map((m) => m.name);
    expect(cells()).toEqual(["Hoàn thành", "Thiếu 2 bài", ""]);
    expect(missing()).toEqual(["Trần Thu Hà", "Đỗ Đức Minh"]);
    // Done with another account, by a colleague's word: also once the whole list is in and does not show it.
    for (const studentId of [w.ha, w.minh]) w.p.submissions.mark({ studentId, classId: CLASS, isoWeek: WEEK, assignmentId: k12, onTime: true, by: "gv" });
    expect(cells()).toEqual(["Hoàn thành", "Hoàn thành", "Hoàn thành"]);
    w.p.imports.record({ classId: CLASS, isoWeek: WEEK, source: "k12", by: "x", rows: 3, unplaced: [], late: 0, complete: true, at: vnDate(2026, 12, 20, 20, 10) });
    expect(cells()).toEqual(["Hoàn thành", "Hoàn thành", "Hoàn thành"]);
    expect([blanksOf(w.table()), missing()]).toEqual([{ teacher: [], k12: false, web: false }, []]);
  });

  it("a Workbook that was handed in is complete without a mark, and nobody is asked for one but the teacher who marks it by hand", () => {
    const w = world();
    const wb = w.set("workbook", 17);
    for (const id of [w.an, w.ha]) w.hand(id, wb);
    const cells = (o: Parameters<typeof w.table>[0] = {}): unknown[] => w.table(o).rows.map((r) => r.cells[0]);
    const [DONE, MISSING] = [{ state: "done", text: "Đã nộp" }, { state: "missing", text: "Chưa nộp" }];
    expect(cells()).toEqual([DONE, DONE, MISSING]);
    expect([blanksOf(w.table()).teacher, w.table().notes, completeCount(w.table())]).toEqual([[], [], 2]);
    // "Chưa chấm" of a teacher in the file says no more than that it is there.
    expect(cells({ file: { cells: new Map([[w.minh, { workbook: readWritten("workbook", "chưa chấm") as NonNullable<ReturnType<typeof readWritten>> }]]), columns: ["workbook"], before: [] } })).toEqual([DONE, DONE, DONE]);
    w.byHand.add(w.ha);
    expect(cells()).toEqual([DONE, { state: "handed", text: "Đã nộp", owner: "teacher" }, MISSING]);
    w.mark(w.ha, "workbook", { assignmentId: wb, value: 7, source: "gv" });
    // The homework site gives its own.
    w.mark(w.an, "workbook", { assignmentId: wb, value: 9.5, source: "import" });
    expect([w.table().rows.map((r) => r.cells[0]?.text), blanksOf(w.table()).teacher]).toEqual([["9,5", "7", "Chưa nộp"], []]);
  });

  it("a mark of his own shows only where a teacher passed the work on to the child; else it is handed in, with no word about it", () => {
    const w = world();
    const wb = w.set("workbook", 17);
    const his = { classId: CLASS, isoWeek: WEEK, kind: "workbook" as const, assignmentId: wb, source: "bot" as const };
    w.p.scores.record({ ...his, studentId: w.an, value: 8.5 });
    w.p.scores.record({ ...his, studentId: w.ha, value: 7, returnedAt: vnDate(2026, 12, 20, 9, 0) });
    w.hand(w.an, wb);
    const t = w.table();
    expect([w.row(t, w.an), w.row(t, w.ha)]).toEqual([["Đã nộp"], ["7"]]);
    expect([blanksOf(t).teacher, t.notes]).toEqual([[], []]);
  });

  it("on Friday only what was due by then is missing; Saturday's work is blank", () => {
    const w = world();
    w.set("workbook", 17);
    w.set("notebook", 19);
    const t = w.table({ final: false, now: vnDate(2026, 12, 18, 20, 30) });
    expect(w.row(t, w.an)).toEqual(["Chưa nộp", ""]);
  });

  it("work after Sunday 20:00 counts as not done, with Vinh's mark or without", () => {
    const w = world();
    const wb = w.set("workbook", 17);
    w.hand(w.an, wb, vnDate(2026, 12, 20, 20, 30));
    w.mark(w.an, "workbook", { assignmentId: wb, value: 9 });
    expect(w.row(w.table(), w.an)).toEqual(["Chưa nộp"]);
  });

  it("a student who joined in the middle counts from their first day", () => {
    const w = world();
    w.set("workbook", 15);
    w.set("notebook", 19);
    d.clock.set(vnDate(2026, 12, 17, 9, 0));
    const [late] = w.p.students.addMany(CLASS, [{ name: "Bùi Gia Bảo", row: 4 }]);
    expect(w.row(w.table(), late?.id ?? "")).toEqual(["", "Chưa nộp"]);
    expect(blanksOf(w.table())).toEqual({ teacher: [], k12: false, web: false });
    d.clock.set(vnDate(2026, 12, 21, 8, 0));
    const [after] = w.p.students.addMany(CLASS, [{ name: "Hồ Nhật Vy", row: 5 }]);
    expect(w.row(w.table(), after?.id ?? "")).toEqual(["", ""]);
  });

  it("a class he took on in the middle of the week: what he received stands there, what he did not is left empty, not called missing", () => {
    const w = world();
    const wb = w.set("workbook", 15);
    w.set("notebook", 19);
    d.db.prepare("UPDATE p_linglot_students SET created_at = ?").run(vnDate(2026, 12, 16, 9, 0).toISOString());
    w.mark(w.an, "workbook", { assignmentId: wb, value: 9 });
    const t = w.table();
    expect([w.row(t, w.an), w.row(t, w.ha)]).toEqual([["9", ""], ["", ""]]);
    expect(blanksOf(t)).toEqual({ teacher: [], k12: false, web: false });
  });

  it("writing a child says is handed in, with no mark on the page, is the teacher's to mark", () => {
    const w = world();
    w.set("summary", 16);
    w.p.claims.add({ studentId: w.an, classId: CLASS, isoWeek: WEEK, kind: "summary", day: "2026-12-16", sourceMsgId: "c1", at: vnDate(2026, 12, 16, 20, 0) });
    w.p.imports.record({ classId: CLASS, isoWeek: WEEK, source: "web", by: "x", rows: 0, unplaced: [], late: 0, complete: true, at: vnDate(2026, 12, 21, 5, 40) });
    const t = w.table();
    expect(w.row(t, w.an)).toEqual(["Đã nộp"]);
    expect(blanksOf(t).teacher).toEqual(["summary"]);
  });

  it("a person's cell in the file wins; “not done yet” gives way to a result that came since, and the approvers hear of it", () => {
    const w = world();
    const wb = w.set("workbook", 17);
    w.mark(w.an, "workbook", { assignmentId: wb, value: 8 });
    w.mark(w.ha, "workbook", { assignmentId: wb, value: 7 });
    const cell = (raw: string) => ({ workbook: readWritten("workbook", raw) as NonNullable<ReturnType<typeof readWritten>> });
    const t = w.table({ file: { cells: new Map([[w.an, cell("9 (chấm lại)")], [w.ha, cell("Not")], [w.minh, cell("Không đạt yêu cầu (AI)")]]), columns: ["workbook"], before: [] } });
    expect(t.rows.map((r) => r.cells[0]?.text)).toEqual(["9", "7", "–"]);
    expect(t.notes.map((n) => n.vi)).toEqual([expect.stringContaining("“Not”"), expect.stringContaining("(AI)")]);
  });

  it("a week with lessons and no readable plan takes last week's columns for the teachers to fill, but the Workbook, which nobody marks", () => {
    const w = world();
    const file: FileWeek = { cells: new Map(), columns: [], before: ["workbook", "notebook"] };
    expect(buildTable(w.p, CLASS, WEEK, MONDAY, { final: true, kinds: ALL, file })).toBeUndefined();
    d.db.prepare("INSERT INTO p_linglot_sessions (id, class_id, date, start_at, end_at, n, status, created_at) VALUES (?, ?, '2026-12-15', ?, ?, 1, 'held', ?)").run(`${CLASS}-2026-12-15-2000`, CLASS, vnDate(2026, 12, 15, 20).toISOString(), vnDate(2026, 12, 15, 21, 45).toISOString(), "x");
    const t = w.table({ file });
    expect([t.columns, blanksOf(t).teacher]).toEqual([["notebook"], ["notebook"]]);
  });
});

describe("praise and what is missing", () => {
  const t = (rows: [string, string, string][]): StatsTable => ({
    columns: ["workbook", "k12"], notes: [],
    rows: rows.map(([id, a, b]) => ({ studentId: id, name: `Bạn ${id}`, cells: (["workbook", "k12"] as const).map((k, i) => {
      const w = readWritten(k, i === 0 ? a : b);
      return w === undefined ? { state: "waiting" as const, text: "" } : { state: w.state, text: w.text, ...(w.share === undefined ? {} : { share: w.share }), ...(w.lacks === undefined ? {} : { lacks: w.lacks }) };
    }) })),
  });

  it("names at most three, by the figures, and only who did everything", () => {
    const x = t([["a", "10", "Rất tốt"], ["b", "9", "Tốt"], ["c", "10", "Chưa làm"], ["d", "8", "Tốt"], ["e", "9", "Rất tốt"], ["f", "10", "Tốt, thiếu 1 bài"]]);
    expect(bestOf(x).map((b) => b.studentId)).toEqual(["a", "e", "b"]);
    expect(bestOf(x)[0]?.what).toBe("Workbook 10; TAK12 Rất tốt");
    expect(bestOf(x, ["a"]).map((b) => b.studentId)).toEqual(["e", "b", "d"]);
    expect(completeCount(x)).toBe(4);
    expect(bestOf(t([["a", "4", "Đạt"], ["b", "", "Rất tốt"]]))).toEqual([]);
    // One Workbook with a mark among those without: it does not make its child the best.
    expect(bestOf(t([["a", "10", "Tốt"], ["b", "Đã nộp", "Rất tốt"], ["c", "Đã nộp", "Tốt"]])).map((b) => `${b.studentId}: ${b.what}`)[0]).toBe("b: TAK12 Rất tốt");
  });

  it("a child's own list: what is missing, and the best result where there is one", () => {
    const x = t([["a", "Chưa nộp", "Rất tốt"], ["b", "5", "Đạt, thiếu 2 bài"]]);
    expect(childOf(x, "a")).toEqual({ missing: [{ vi: "Workbook", en: "Workbook" }], part: [], good: { vi: "TAK12", en: "TAK12" } });
    expect(childOf(x, "b").missing.map((m) => m.vi)).toEqual(["2 bài TAK12"]);
    expect(changesOf(x, t([["a", "8", "Rất tốt"], ["b", "5", "Đạt, thiếu 2 bài"]])).map((c) => c.vi)).toEqual(["Workbook của Bạn a: Chưa nộp → 8"]);
  });
});
