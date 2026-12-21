import type { Clock, Db } from "@linglot/core";
import type { StudentStore } from "../../src/students.js";
import type { Families } from "../../src/domain/families.js";

const DAY = 86_400_000;

/** One student a teacher marks by hand in a week, who chose them, and whether the teachers were told and the work done. */
export type HandMarkedTurn = { classId: string; isoWeek: string; studentId: string; setBy: string; setAt: Date; announcedAt?: Date; doneBy?: string; doneAt?: Date };

type Row = { class_id: string; iso_week: string; student_id: string; set_by: string; set_at: string; announced_at: string | null; done_by: string | null; done_at: string | null };

function toTurn(r: Row): HandMarkedTurn {
  const t: HandMarkedTurn = { classId: r.class_id, isoWeek: r.iso_week, studentId: r.student_id, setBy: r.set_by, setAt: new Date(r.set_at) };
  if (r.announced_at !== null) t.announcedAt = new Date(r.announced_at);
  if (r.done_by !== null) t.doneBy = r.done_by;
  if (r.done_at !== null) t.doneAt = new Date(r.done_at);
  return t;
}

/**
 * The students a teacher marks by hand each week (Điều 7.4: at least one student a week, in turn; table `f_hand_marked_turns`).
 * Grading reads `holds` and leaves that student's Workbook unmarked. `pick` chooses in rotation: nobody has a second turn before
 * everybody had one, new students first, paused students skipped.
 */
export class HandMarked {
  private readonly db: Db;
  private readonly clock: Pick<Clock, "now">;
  private readonly students: Pick<StudentStore, "list" | "joinedSince">;
  private readonly families: Pick<Families, "pausedUntil">;
  private readonly active: () => boolean;

  constructor(o: { db: Db; clock: Pick<Clock, "now">; students: Pick<StudentStore, "list" | "joinedSince">; families: Pick<Families, "pausedUntil">; active: () => boolean }) {
    this.db = o.db;
    this.clock = o.clock;
    this.students = o.students;
    this.families = o.families;
    this.active = o.active;
  }

  /** The week's students of a class, in the order they were set. */
  turnsOf(classId: string, isoWeek: string): HandMarkedTurn[] {
    return (this.db.prepare("SELECT * FROM f_hand_marked_turns WHERE class_id = ? AND iso_week = ? ORDER BY set_at, rowid").all(classId, isoWeek) as Row[]).map(toTurn);
  }

  /** Every class's turns of the week. */
  turnsOfWeek(isoWeek: string): HandMarkedTurn[] {
    return (this.db.prepare("SELECT * FROM f_hand_marked_turns WHERE iso_week = ? ORDER BY class_id, set_at, rowid").all(isoWeek) as Row[]).map(toTurn);
  }

  /** True when the teacher marks this student's work of the week by hand (never while the feature is off). */
  holds(classId: string, isoWeek: string, studentId: string): boolean {
    if (!this.active()) return false;
    return this.db.prepare("SELECT 1 AS x FROM f_hand_marked_turns WHERE class_id = ? AND iso_week = ? AND student_id = ?").get(classId, isoWeek, studentId) !== undefined;
  }

  /**
   * The `n` students to mark by hand in `isoWeek`: among active, not paused students those with the fewest turns before this week;
   * of them a student in their first `newDays` days first, then the one whose last turn is oldest (never had one first), then the
   * class list's order. Fewer when the class has fewer students.
   */
  pick(classId: string, isoWeek: string, n: number, o: { newDays?: number } = {}): string[] {
    const roster = this.students.list(classId).filter((s) => this.families.pausedUntil(s.id) === undefined);
    if (roster.length === 0) return [];
    const count = new Map<string, number>();
    const last = new Map<string, string>();
    for (const r of this.db.prepare("SELECT student_id, iso_week FROM f_hand_marked_turns WHERE class_id = ? AND iso_week < ? ORDER BY iso_week").all(classId, isoWeek) as { student_id: string; iso_week: string }[]) {
      count.set(r.student_id, (count.get(r.student_id) ?? 0) + 1);
      last.set(r.student_id, r.iso_week);
    }
    const fresh = new Set(this.students.joinedSince(classId, new Date(this.clock.now().getTime() - (o.newDays ?? 14) * DAY)).map((s) => s.id));
    return roster
      .map((s, i) => ({ id: s.id, i, turns: count.get(s.id) ?? 0, last: last.get(s.id) ?? "", fresh: fresh.has(s.id) }))
      .sort((a, b) => a.turns - b.turns || Number(b.fresh) - Number(a.fresh) || a.last.localeCompare(b.last) || a.i - b.i)
      .slice(0, n)
      .map((x) => x.id);
  }

  /**
   * Makes `studentIds` the week's students: a student who is not on the list and whose work is not marked yet is dropped, a new
   * one is added (not yet told to the teachers unless `told`); one already done stays. Returns what changed.
   */
  replace(classId: string, isoWeek: string, studentIds: string[], by: string, told = false): { added: string[]; dropped: string[] } {
    const at = this.clock.now().toISOString();
    return this.db.transaction(() => {
      const now = this.turnsOf(classId, isoWeek);
      const dropped = now.filter((t) => t.doneAt === undefined && !studentIds.includes(t.studentId)).map((t) => t.studentId);
      for (const id of dropped) this.db.prepare("DELETE FROM f_hand_marked_turns WHERE class_id = ? AND iso_week = ? AND student_id = ?").run(classId, isoWeek, id);
      const added = studentIds.filter((id) => !now.some((t) => t.studentId === id));
      for (const id of added) {
        this.db
          .prepare("INSERT INTO f_hand_marked_turns (class_id, iso_week, student_id, set_by, set_at, announced_at) VALUES (?, ?, ?, ?, ?, ?)")
          .run(classId, isoWeek, id, by, at, told ? at : null);
      }
      return { added, dropped };
    })();
  }

  /** The teachers were told of every turn of the week set so far. */
  announced(classId: string, isoWeek: string): void {
    this.db.prepare("UPDATE f_hand_marked_turns SET announced_at = ? WHERE class_id = ? AND iso_week = ? AND announced_at IS NULL").run(this.clock.now().toISOString(), classId, isoWeek);
  }

  /** The teacher marked the student's work. False when they have no turn this week or it was done already. */
  done(classId: string, isoWeek: string, studentId: string, by: string): boolean {
    return (
      this.db
        .prepare("UPDATE f_hand_marked_turns SET done_by = ?, done_at = ? WHERE class_id = ? AND iso_week = ? AND student_id = ? AND done_at IS NULL")
        .run(by, this.clock.now().toISOString(), classId, isoWeek, studentId).changes > 0
    );
  }

  /** The keys of the messages that told the teachers of the week's choice, oldest first. */
  messageKeys(classId: string, isoWeek: string): string[] {
    return (this.db.prepare("SELECT key FROM f_hand_marked_msgs WHERE class_id = ? AND iso_week = ? ORDER BY at, rowid").all(classId, isoWeek) as { key: string }[]).map((r) => r.key);
  }

  /** Records a message that told the teachers; false when the key was recorded before. */
  recordMessage(key: string, classId: string, isoWeek: string): boolean {
    return this.db.prepare("INSERT INTO f_hand_marked_msgs (key, class_id, iso_week, at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING").run(key, classId, isoWeek, this.clock.now().toISOString()).changes > 0;
  }
}
