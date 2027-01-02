import { vnDate, type Mode } from "@linglot/core";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import { ClassStore, createLinglotPack, ImportStore, ScoreStore, StudentStore, SubmissionStore, WeekStore, type LinglotEmit, type LinglotEvents } from "../../src/index.js";
import { FakeSheets } from "./fake-sheets.js";

/* A class on the Monday its weekly stats are due, set up straight in the stores, for the tests of that table. */

export const FEATURE = "weekly-stats";
export const CLASS = "B2.2";
export const WEEK = "2026-W52";
export const GV = "gv-co-lan";
export const BQL = "bql-co-ha";
export const CONTROL = "control";
export const TEACHERS = "g-gv-b2-2";
export const MG = "g-mg-b2-2";
export const PG_HA = "g-pg-b2-2-ha";
export const PG_AN = "g-pg-b2-2-an";
export const SHEET = "sheet-b2-2";
export const OWN = "THỬ NGHIỆM TRỢ GIẢNG";

export type World = { t: TestBot; fake: FakeSheets; an: string; ha: string; minh: string; wb: string; posted: LinglotEvents["stats.posted"][] };

/**
 * B2.2 on Monday 28/12 at 08:55, with its three groups, the private groups of An and Hà, and its file. Last week's plan set a
 * Workbook, TAK12 and the notebook. An did everything well; Hà lacks the notebook; Minh handed in his Workbook, marked or not (`marked`).
 * With `writing` the first piece is a written summary instead, marked on the web page, and no teacher has marked Minh's.
 */
export async function statsBot(o: { mode?: Mode; submissions?: Mode; at?: Date; marked?: boolean; writing?: boolean; k12?: boolean; teachers?: boolean; /** The tables of the weekly check of the main groups, which itself is off. */ check?: boolean; /** More features. */ extra?: string[] } = {}): Promise<World> {
  const first = o.writing ? "summary" : "workbook";
  const fake = new FakeSheets({ [SHEET]: { "THỐNG KÊ BÀI TẬP": [["Họ Tên", "Tuần 15 (14/12 - 20/12)"], ["", "Workbook", "K12"], ["Lê An", "9", "Tốt"]] } });
  const t = await createTestBot({
    pack: createLinglotPack({ sheets: fake }), start: o.at ?? vnDate(2026, 12, 28, 8, 55), enabled: [FEATURE, "classes-timetable", "teacher-watch", "submissions", ...(o.check ? ["post-check"] : []), ...(o.extra ?? [])],
    modes: { [FEATURE]: o.mode ?? "auto", "teacher-watch": "auto", submissions: o.submissions ?? "auto", ...(o.check ? { "post-check": "off" as const } : {}) }, heartbeatMs: 3_600_000,
  });

  const db = t.bot.services.db;
  const d = t.bot.services.directory;
  const s = { db, clock: t.clock, emit: () => {} };
  new ClassStore({ ...s, directory: d }).upsert(CLASS, { gvId: GV, startDate: "2026-09-07", sheetId: SHEET }, "test");
  d.grantRole(GV, "gv", { classId: CLASS });
  d.grantRole(BQL, "bql");
  // The class has been with him since the course began.
  const [an, ha, minh] = new StudentStore(db, { now: () => vnDate(2026, 9, 7, 8, 0) }).addMany(CLASS, [{ name: "Lê An", row: 1 }, { name: "Trần Thu Hà", row: 2 }, { name: "Đỗ Đức Minh", row: 3 }]).map((x) => x.id) as [string, string, string];
  const group = (id: string, kind: "main" | "teachers" | "private", subjectId?: string): void => {
    d.upsertGroup({ zaloId: id, name: id, memberCount: 4 });
    d.classifyGroup(id, { kind, classId: CLASS, ...(subjectId ? { subjectId } : {}), confidence: 1, evidence: { source: "person", detail: "test", at: t.clock.now() } });
  };
  group(MG, "main");
  if (o.teachers !== false) group(TEACHERS, "teachers");
  group(PG_AN, "private", an);
  group(PG_HA, "private", ha);
  t.familiesOn();
  const w = new WeekStore(s);
  w.upsert(CLASS, WEEK, { startDate: "2026-12-21", status: "posted" }, "test");
  const set = (kind: "workbook" | "summary" | "k12" | "notebook", day: number): string => w.addAssignment({ classId: CLASS, isoWeek: WEEK, kind, title: kind, dueAt: vnDate(2026, 12, day, 23, 59) });
  const [wb, k12, book] = [set(first, 24), set("k12", 25), set("notebook", 26)];
  const scores = new ScoreStore(s);
  const mark = (studentId: string, value: number): void => scores.record({ classId: CLASS, isoWeek: WEEK, studentId, kind: first, assignmentId: wb, value, ...(o.writing ? { source: "import" as const } : { source: "bot" as const, returnedAt: vnDate(2026, 12, 24, 21, 0) }) });
  const tak = (studentId: string, correct: number): void => scores.record({ classId: CLASS, isoWeek: WEEK, studentId, kind: "k12", assignmentId: k12, correct, assigned: 20, source: "import" });
  const hand = (studentId: string, assignmentId: string): void =>
    void new SubmissionStore(s).record({ studentId, classId: CLASS, isoWeek: WEEK, assignmentId, mediaIds: ["m"], receivedAt: vnDate(2026, 12, 24, 20, 0), sourceMsgId: `${studentId}-${assignmentId}`, classifiedBy: "rule", confidence: 0.9 });
  mark(an, 9.5);
  mark(ha, 8);
  if (o.marked !== false && !o.writing) mark(minh, 6);
  if (o.writing) new ImportStore(s).record({ classId: CLASS, isoWeek: WEEK, source: "web", by: BQL, rows: 3, unplaced: [], late: 0, complete: true, at: vnDate(2026, 12, 27, 5, 40) });
  hand(minh, wb);
  hand(an, book);
  hand(minh, book);
  if (o.k12 !== false) {
    tak(an, 19);
    tak(ha, 18);
    tak(minh, 4);
    new ImportStore(s).record({ classId: CLASS, isoWeek: WEEK, source: "k12", by: BQL, rows: 3, unplaced: [], late: 0, complete: true, at: vnDate(2026, 12, 27, 20, 15) });
  }
  const posted: World["posted"] = [];
  (t.bot.services.events as unknown as { on(n: "stats.posted", f: (e: LinglotEvents["stats.posted"]) => void): void }).on("stats.posted", (e) => void posted.push(e));
  return { t, fake, an, ha, minh, wb, posted };
}

/** Drawing a picture takes real time, which the fake clock does not wait for: runs on until nothing new is written. */
export async function quiet(t: TestBot): Promise<void> {
  const count = (): number => (t.bot.services.db.prepare("SELECT (SELECT COUNT(*) FROM outbox) + (SELECT COUNT(*) FROM asks) AS n").get() as { n: number }).n;
  let last = -1;
  for (let same = 0, i = 0; i < 400 && same < 8; i++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    await t.run(0);
    const n = count();
    same = n === last ? same + 1 : 0;
    last = n;
  }
  await t.flush();
}
export async function until(t: TestBot, d: number, h: number, m: number): Promise<void> {
  await t.run(vnDate(2026, 12, d, h, m).getTime() - t.clock.now().getTime());
  await quiet(t);
}
export const sent = (t: TestBot, thread: string) => t.channel.sent.filter((m) => m.threadId === thread);
export const texts = (t: TestBot, thread: string): string[] => sent(t, thread).map((m) => m.text ?? "");
export const round = (t: TestBot) => t.bot.services.db.prepare("SELECT round, status, approved_by FROM f_weekly_stats_rounds WHERE class_id = ? AND iso_week = ?").get(CLASS, WEEK);
/** The table as it stands, row by row. */
export const table = (t: TestBot): string[][] => {
  const r = t.bot.services.db.prepare("SELECT args_json AS a FROM f_weekly_stats_rounds WHERE class_id = ?").get(CLASS) as { a: string };
  return (JSON.parse(r.a) as { table: { rows: { name: string; cells: { text: string }[] }[] } }).table.rows.map((x) => [x.name, ...x.cells.map((c) => c.text)]);
};
export const openAsks = (t: TestBot): number => (t.bot.services.db.prepare("SELECT COUNT(*) AS n FROM asks WHERE state = 'open'").get() as { n: number }).n;
/** The scores as a feature writes them, with the pack's event. */
export const store = (t: TestBot): ScoreStore => {
  const bus = t.bot.services.events as unknown as { emit(n: string, e: unknown): Promise<void> };
  const emit: LinglotEmit = (n, e) => void bus.emit(n, e);
  return new ScoreStore({ db: t.bot.services.db, clock: t.clock, emit });
};
