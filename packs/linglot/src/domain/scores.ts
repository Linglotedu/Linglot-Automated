import type { Clock, Db } from "@linglot/core";
import type { AssignmentKind, LinglotEmit } from "./events.js";

/** The levels of Điều 16.1, best first. */
export const K12_LEVELS = ["Rất tốt", "Hoàn thành", "Đạt", "Chưa đạt"] as const;
export type K12Level = (typeof K12_LEVELS)[number];

/**
 * The Điều 16.1 level of a K12 result: ≥ 90 % Rất tốt, ≥ 70 % Hoàn thành, ≥ 50 % Đạt, else Chưa đạt. Extra questions
 * done count up to the number assigned (the level never goes above 100 %); the real numbers are kept with the score
 * (feature architecture §2.5, an interpretation to confirm with BQL, F-12). Whole-number arithmetic, so 63/90 is
 * exactly 70 %.
 */
export function k12Level(correct: number, assigned: number): K12Level {
  if (!Number.isInteger(correct) || !Number.isInteger(assigned) || correct < 0 || assigned <= 0) {
    throw new RangeError(`Invalid K12 result ${correct}/${assigned}`);
  }
  const c = Math.min(correct, assigned);
  if (c * 100 >= assigned * 90) return "Rất tốt";
  if (c * 100 >= assigned * 70) return "Hoàn thành";
  if (c * 100 >= assigned * 50) return "Đạt";
  return "Chưa đạt";
}

/** Where a score came from. A person's (gv, ta, import) is never replaced by the bot's (bot, screenshot). */
export type ScoreSource = "bot" | "screenshot" | "gv" | "ta" | "import";
const BY_BOT: ReadonlySet<ScoreSource> = new Set(["bot", "screenshot"]);

/** A student's score for one kind of homework in a week (feature architecture §2.1, §2.3). */
export type Score = {
  classId: string;
  isoWeek: string;
  studentId: string;
  kind: AssignmentKind;
  assignmentId?: string;
  /** A number (Workbook /10, shadowing, summary). Stored as a number so a sheet never reads it as a date. */
  value?: number;
  /** A level (K12: Điều 16; notebook: "Đầy đủ" / "Thiếu" …). For K12 with `correct`/`assigned` and no level, computed. */
  level?: string;
  correct?: number;
  assigned?: number;
  remark?: string;
  source: ScoreSource;
  reviewedBy?: string;
  returnedAt?: Date;
};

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
   * Stores the score and emits `score.recorded`. A K12 score with `correct`/`assigned` and no level gets its Điều 16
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
    if (BY_BOT.has(s.source)) {
      const person = this.db.prepare(`SELECT 1 FROM p_linglot_scores WHERE ${sameWork} AND source NOT IN ('bot', 'screenshot') LIMIT 1`).get(...sameWorkArgs);
      if (person !== undefined) return;
    } else {
      // A person's score replaces the bot's reading of the same work, whichever row the reading sits in.
      this.db.prepare(`DELETE FROM p_linglot_scores WHERE ${sameWork} AND source IN ('bot', 'screenshot') AND assignment_id <> ?`).run(...sameWorkArgs, key[4]);
    }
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

  /** The scores of a class's week, by student then kind. */
  forWeek(classId: string, isoWeek: string): Score[] {
    const rows = this.db.prepare("SELECT * FROM p_linglot_scores WHERE class_id = ? AND iso_week = ? ORDER BY student_id, kind, assignment_id").all(classId, isoWeek) as ScoreRow[];
    return rows.map(toScore);
  }
}
