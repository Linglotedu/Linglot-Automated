import type { Clock, Db } from "@linglot/core";
import type { AssignmentKind } from "./events.js";

/**
 * "Em nộp rồi": a student (or their parent) says a piece of work done on a site is finished. It stops the questions
 * about that work; it is never a mark and never counts as handed in (requirements §7).
 */
export type Claim = { studentId: string; classId: string; isoWeek: string; kind: AssignmentKind; /** The day it is about, yyyy-mm-dd. */ day: string; sourceMsgId: string; at: Date };

type Row = { student_id: string; class_id: string; iso_week: string; kind: string; day: string; source_msg_id: string; at: string };

const toClaim = (r: Row): Claim => ({
  studentId: r.student_id, classId: r.class_id, isoWeek: r.iso_week, kind: r.kind as AssignmentKind, day: r.day, sourceMsgId: r.source_msg_id, at: new Date(r.at),
});

/** Pack table `p_linglot_claims`: one claim per student, kind and day. */
export class ClaimStore {
  constructor(private readonly o: { db: Db; clock: Pick<Clock, "now"> }) {}

  /** False when the same was claimed before. */
  add(c: Omit<Claim, "at"> & { at?: Date }): boolean {
    return (
      this.o.db
        .prepare("INSERT INTO p_linglot_claims (student_id, class_id, iso_week, kind, day, source_msg_id, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
        .run(c.studentId, c.classId, c.isoWeek, c.kind, c.day, c.sourceMsgId, (c.at ?? this.o.clock.now()).toISOString()).changes > 0
    );
  }

  forWeek(classId: string, isoWeek: string): Claim[] {
    return (this.o.db.prepare("SELECT * FROM p_linglot_claims WHERE class_id = ? AND iso_week = ? ORDER BY at, student_id").all(classId, isoWeek) as Row[]).map(toClaim);
  }

  has(studentId: string, kind: AssignmentKind, isoWeek: string): boolean {
    return this.o.db.prepare("SELECT 1 FROM p_linglot_claims WHERE student_id = ? AND kind = ? AND iso_week = ?").get(studentId, kind, isoWeek) !== undefined;
  }
}
