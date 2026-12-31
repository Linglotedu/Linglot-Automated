import type { Clock, Db, Lang } from "@linglot/core";
import type { AssignmentKind, LinglotEmit } from "./events.js";

/** The TAK12 levels, best first (BS-1 §10). "Chưa làm" is no level: it says that nothing was done. */
export const K12_LEVELS = ["Rất tốt", "Tốt", "Khá", "Đạt", "Không đạt"] as const;
export type K12Level = (typeof K12_LEVELS)[number];

/**
 * The level of a TAK12 result (BS-1 §10): of 20 questions, 18 right are Rất tốt, 15 Tốt, 10 Khá, 7 Đạt, fewer Không đạt. A
 * paper of another length is judged by the same shares (90, 75, 50, 35 %). Extra questions done count up to the number
 * assigned. Whole-number arithmetic, so 27/36 is exactly 75 %.
 */
export function k12Level(correct: number, assigned: number): K12Level {
  if (!Number.isInteger(correct) || !Number.isInteger(assigned) || correct < 0 || assigned <= 0) {
    throw new RangeError(`Invalid K12 result ${correct}/${assigned}`);
  }
  const share = Math.min(correct, assigned) * 100;
  if (share >= assigned * 90) return "Rất tốt";
  if (share >= assigned * 75) return "Tốt";
  if (share >= assigned * 50) return "Khá";
  if (share >= assigned * 35) return "Đạt";
  return "Không đạt";
}

/** What a TAK12 result is called when the site says that every exercise was done and not how well. */
export const K12_DONE = "Hoàn thành";

/** A mark as people write it: "8,5" in Vietnamese, "8.5" in English; one decimal at most, halves up (8.25 is "8,3"). */
export function formatScore(x: number, lang: Lang): string {
  // toFixed removes binary noise first, so a value meant to be exactly half a tenth rounds up.
  const s = String(Math.round(Number((x * 10).toFixed(9))) / 10);
  return lang === "vi" ? s.replace(".", ",") : s;
}

/**
 * Where a score came from. A person's (gv, ta, import) is never replaced by the bot's (bot, screenshot), except a count of K12 (`COUNT`).
 * `bot`: a mark he gave a Workbook page himself; the table holds some, and none is added.
 */
export type ScoreSource = "bot" | "screenshot" | "gv" | "ta" | "import";
const BY_BOT: ReadonlySet<ScoreSource> = new Set(["bot", "screenshot"]);
/** The rows that K12's list of exercises left ("Hoàn thành", "thiếu 1 bài"): they say nothing of how well, so any result takes their place. */
const COUNT = "(source = 'import' AND kind = 'k12' AND correct IS NULL)";

/** A student's score for one kind of homework in a week (feature architecture §2.1, §2.3). */
export type Score = {
  classId: string;
  isoWeek: string;
  studentId: string;
  kind: AssignmentKind;
  assignmentId?: string;
  /** A number (Workbook and writing /10, shadowing in %). Stored as a number so a sheet never reads it as a date. */
  value?: number;
  /** A level (K12, see `k12Level`) or the word a teacher wrote for a book. For K12 with `correct`/`assigned` and no level, computed. */
  level?: string;
  correct?: number;
  assigned?: number;
  remark?: string;
  source: ScoreSource;
  reviewedBy?: string;
  returnedAt?: Date;
};

/** A mark people are told: any but one of his own that no teacher passed on to the child. */
export const isTold = (s: Pick<Score, "source" | "returnedAt">): boolean => s.source !== "bot" || s.returnedAt !== undefined;

/** A TAK12 line that only says what is missing ("thiếu 1 bài"), with no result: the work is not done yet. */
export const onlyLacks = (s: Score): boolean => s.kind === "k12" && s.level === undefined && s.correct === undefined;

type ScoreRow = {
  class_id: string;
  iso_week: string;
  student_id: string;
  kind: string;
  assignment_id: string;
  value: number | null;
  level: string | null;
  correct: number | null;
  assigned: number | null;
  remark: string | null;
  source: string;
  reviewed_by: string | null;
  returned_at: string | null;
};

function toScore(r: ScoreRow): Score {
  const s: Score = { classId: r.class_id, isoWeek: r.iso_week, studentId: r.student_id, kind: r.kind as AssignmentKind, source: r.source as ScoreSource };
  if (r.assignment_id !== "") s.assignmentId = r.assignment_id;
  if (r.value !== null) s.value = r.value;
  if (r.level !== null) s.level = r.level;
  if (r.correct !== null) s.correct = r.correct;
  if (r.assigned !== null) s.assigned = r.assigned;
  if (r.remark !== null) s.remark = r.remark;
  if (r.reviewed_by !== null) s.reviewedBy = r.reviewed_by;
  if (r.returned_at !== null) s.returnedAt = new Date(r.returned_at);
  return s;
}

/** Scores of each week (pack table `p_linglot_scores`): one per student, kind and assignment; the latest replaces the last. */
export class ScoreStore {
  private readonly db: Db;
  private readonly clock: Pick<Clock, "now">;
  private readonly emit: LinglotEmit;

  constructor(o: { db: Db; clock: Pick<Clock, "now">; emit: LinglotEmit }) {
    this.db = o.db;
    this.clock = o.clock;
    this.emit = o.emit;
  }

  /**
   * Stores the score and emits `score.recorded`. A K12 score with `correct`/`assigned` and no level gets its
   * level. A score the bot read (bot, screenshot) never replaces one a person gave, and a person's replaces the bot's for
   * the same work (the same assignment, or either score without one); the same score twice changes nothing.
   */
  record(s: Score): void {
    const level = s.level ?? (s.kind === "k12" && s.correct !== undefined && s.assigned !== undefined ? k12Level(s.correct, s.assigned) : undefined);
    const key = [s.classId, s.isoWeek, s.studentId, s.kind, s.assignmentId ?? ""] as const;
    const prev = this.db.prepare("SELECT * FROM p_linglot_scores WHERE class_id = ? AND iso_week = ? AND student_id = ? AND kind = ? AND assignment_id = ?").get(...key) as ScoreRow | undefined;
    // Rows "for the same work": the same assignment, or either side without one (a typed score in a week with no single
    // assignment of the kind, against a screenshot's row that has one, is still the same homework).
    const sameWork = "class_id = ? AND iso_week = ? AND student_id = ? AND kind = ? AND (assignment_id = ? OR assignment_id = '' OR ? = '')";
    const sameWorkArgs = [...key, key[4]] as const;
    const count = s.source === "import" && s.kind === "k12" && s.correct === undefined;
    if (count || BY_BOT.has(s.source)) {
      // A person's score stays when the bot reads the work again, and any result stays when only exercises were counted.
      const stronger = count ? `NOT ${COUNT}` : `source NOT IN ('bot', 'screenshot') AND NOT ${COUNT}`;
      if (this.db.prepare(`SELECT 1 FROM p_linglot_scores WHERE ${sameWork} AND ${stronger} LIMIT 1`).get(...sameWorkArgs) !== undefined) return;
    }
    // A person's score replaces the bot's reading of the same work, and any result a count, whichever row that sits in.
    const weaker = count || BY_BOT.has(s.source) ? COUNT : `(source IN ('bot', 'screenshot') OR ${COUNT})`;
    this.db.prepare(`DELETE FROM p_linglot_scores WHERE ${sameWork} AND ${weaker} AND assignment_id <> ?`).run(...sameWorkArgs, key[4]);
    const row = [s.value ?? null, level ?? null, s.correct ?? null, s.assigned ?? null, s.remark ?? null, s.source, s.reviewedBy ?? null, s.returnedAt?.toISOString() ?? null] as const;
    if (prev && JSON.stringify([prev.value, prev.level, prev.correct, prev.assigned, prev.remark, prev.source, prev.reviewed_by, prev.returned_at]) === JSON.stringify(row)) return;
    this.db
      .prepare(
        `INSERT INTO p_linglot_scores (class_id, iso_week, student_id, kind, assignment_id, value, level, correct, assigned, remark, source, reviewed_by, returned_at, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (class_id, iso_week, student_id, kind, assignment_id) DO UPDATE SET value = excluded.value, level = excluded.level,
           correct = excluded.correct, assigned = excluded.assigned, remark = excluded.remark, source = excluded.source,
           reviewed_by = excluded.reviewed_by, returned_at = excluded.returned_at, recorded_at = excluded.recorded_at`,
      )
      .run(...key, ...row, this.clock.now().toISOString());
    this.emit("score.recorded", {
      classId: s.classId,
      isoWeek: s.isoWeek,
      studentId: s.studentId,
      kind: s.kind,
      source: s.source,
      ...(level === undefined ? {} : { level }),
      ...(s.value === undefined ? {} : { value: s.value }),
    });
  }

  /**
   * Takes back what a list from outside gave for these kinds of homework that week (it was of another week, or no list at all). Marks of people
   * and his own stay. Returns the children who had one; whoever follows the marks looks at the week again. `of`: only this child's for this homework.
   */
  dropImported(classId: string, isoWeek: string, kinds: readonly AssignmentKind[], of?: { studentId: string; assignmentId: string }): string[] {
    const gone = this.db
      .prepare(`DELETE FROM p_linglot_scores WHERE class_id = ? AND iso_week = ? AND source = 'import' AND kind IN (${kinds.map(() => "?").join(", ")})${of === undefined ? "" : " AND student_id = ? AND assignment_id = ?"} RETURNING student_id, kind`)
      .all(classId, isoWeek, ...kinds, ...(of === undefined ? [] : [of.studentId, of.assignmentId])) as { student_id: string; kind: AssignmentKind }[];
    for (const g of gone) this.emit("score.recorded", { classId, isoWeek, studentId: g.student_id, kind: g.kind, source: "import" });
    return [...new Set(gone.map((g) => g.student_id))];
  }

  /** The scores of a class's week, by student then kind. One of homework that is no longer on the plan counts only while there is none of homework of that kind that is. */
  forWeek(classId: string, isoWeek: string): Score[] {
    const rows = this.db
      .prepare("SELECT s.*, a.id AS planned FROM p_linglot_scores s LEFT JOIN p_linglot_assignments a ON a.id = s.assignment_id WHERE s.class_id = ? AND s.iso_week = ? ORDER BY s.student_id, s.kind, s.assignment_id")
      .all(classId, isoWeek) as (ScoreRow & { planned: string | null })[];
    const replaced = (r: (typeof rows)[number]): boolean => r.assignment_id !== "" && r.planned === null && rows.some((x) => x.planned !== null && x.student_id === r.student_id && x.kind === r.kind);
    return rows.filter((r) => !replaced(r)).map(toScore);
  }
}
