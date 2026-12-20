import type { Clock, Db } from "@linglot/core";
import type { StudentStore } from "../students.js";
import type { Families } from "./families.js";
import { GvRotation } from "./gradings.js";

const DAY = 86_400_000;

/** A class's rotation turn of a week: the student the GV grades by hand, who chose it, and when the GV said it was done. */
export type RotationTurn = { classId: string; isoWeek: string; studentId: string; setBy: string; setAt: Date; doneBy?: string; doneAt?: Date };

type TurnRow = { class_id: string; iso_week: string; student_id: string; set_by: string; set_at: string; done_by: string | null; done_at: string | null };

function toTurn(r: TurnRow): RotationTurn {
  const t: RotationTurn = { classId: r.class_id, isoWeek: r.iso_week, studentId: r.student_id, setBy: r.set_by, setAt: new Date(r.set_at) };
  if (r.done_by !== null) t.doneBy = r.done_by;
  if (r.done_at !== null) t.doneAt = new Date(r.done_at);
  return t;
}

/**
 * The GV's turn of grading one student a week by hand (Điều 7.4; pack table `p_linglot_rotation`, which Phase 3's grading
 * reads to hide that student's grading from the batch). `next` picks the student: never the same twice before every
 * student had a turn, new students first in their first `newDays` days, paused students skipped.
 */
export class RotationStore extends GvRotation {
  private readonly rdb: Db;
  private readonly clock: Pick<Clock, "now">;
  private readonly students: Pick<StudentStore, "list" | "joinedSince">;
  private readonly families: Pick<Families, "pausedUntil">;

  constructor(o: { db: Db; clock: Pick<Clock, "now">; students: Pick<StudentStore, "list" | "joinedSince">; families: Pick<Families, "pausedUntil"> }) {
    super(o.db);
    this.rdb = o.db;
    this.clock = o.clock;
    this.students = o.students;
    this.families = o.families;
  }

  /** The week's turn, if one was set. */
  turnOf(classId: string, isoWeek: string): RotationTurn | undefined {
    const r = this.rdb.prepare("SELECT * FROM p_linglot_rotation WHERE class_id = ? AND iso_week = ?").get(classId, isoWeek) as TurnRow | undefined;
    return r ? toTurn(r) : undefined;
  }

  /** The class's turns before `isoWeek`, oldest first. */
  history(classId: string, beforeWeek?: string): RotationTurn[] {
    const rows = this.rdb.prepare("SELECT * FROM p_linglot_rotation WHERE class_id = ? AND iso_week < ? ORDER BY iso_week").all(classId, beforeWeek ?? "9999-W99") as TurnRow[];
    return rows.map(toTurn);
  }

  /**
   * The student whose work the GV grades by hand in `isoWeek`: the week's turn when one is set, else the choice: among
   * active, not paused students, those with the fewest turns so far; of them a student in their first `newDays` days
   * first, then the one whose last turn is oldest (never first), then the class list's order. Undefined for a class with
   * nobody to pick.
   */
  next(classId: string, isoWeek: string, o: { newDays?: number } = {}): string | undefined {
    const set = this.turnOf(classId, isoWeek);
    if (set) return set.studentId;
    const now = this.clock.now();
    const roster = this.students.list(classId).filter((s) => this.families.pausedUntil(s.id) === undefined);
    if (roster.length === 0) return undefined;
    const turns = this.history(classId, isoWeek);
    const count = new Map<string, number>();
    const last = new Map<string, string>();
    for (const t of turns) {
      count.set(t.studentId, (count.get(t.studentId) ?? 0) + 1);
      last.set(t.studentId, t.isoWeek);
    }
    const fresh = new Set(this.students.joinedSince(classId, new Date(now.getTime() - (o.newDays ?? 14) * DAY)).map((s) => s.id));
    const ranked = roster
      .map((s, i) => ({ id: s.id, i, turns: count.get(s.id) ?? 0, last: last.get(s.id) ?? "", fresh: fresh.has(s.id) }))
      .sort((a, b) => a.turns - b.turns || Number(b.fresh) - Number(a.fresh) || a.last.localeCompare(b.last) || a.i - b.i);
    return ranked[0]?.id;
  }

  /** Stores the week's turn; a turn already set for the week is kept (returns false). */
  set(classId: string, isoWeek: string, studentId: string, by: string): boolean {
    return (
      this.rdb
        .prepare("INSERT INTO p_linglot_rotation (class_id, iso_week, student_id, set_by, set_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
        .run(classId, isoWeek, studentId, by, this.clock.now().toISOString()).changes > 0
    );
  }

  /** The GV graded the week's student by hand. False when the week has no turn or it was already done. */
  done(classId: string, isoWeek: string, by: string): boolean {
    return this.rdb.prepare("UPDATE p_linglot_rotation SET done_by = ?, done_at = ? WHERE class_id = ? AND iso_week = ? AND done_at IS NULL").run(by, this.clock.now().toISOString(), classId, isoWeek).changes > 0;
  }
}
