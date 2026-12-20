import { randomUUID } from "node:crypto";
import type { Clock, Db } from "@linglot/core";

/** A lesson a student missed, with what was taught (from GV CHÍNH). */
export type MissedLesson = { sessionId: string; n?: number; date: string; content: string };

/**
 * Make-up lessons for a student who missed two lessons in a row (requirements §12 "Kèm bù"): Vinh proposes a number, the
 * management orders one, the class's teacher gives them. Nothing is assigned without the order.
 */
export type MakeUp = {
  id: string;
  studentId: string;
  classId: string;
  missed: MissedLesson[];
  proposed: number;
  state: "asked" | "ordered" | "declined" | "done";
  ordered?: number;
  decidedBy?: string;
  decidedAt?: Date;
  /** The lessons given so far. */
  given: { by: string; at: Date; note?: string }[];
  askedAt: Date;
  remindedAt?: Date;
};

type Row = {
  id: string; student_id: string; class_id: string; missed_json: string; proposed: number; state: string; ordered: number | null; decided_by: string | null;
  decided_at: string | null; given_json: string; asked_at: string; reminded_at: string | null;
};

function toMakeUp(r: Row): MakeUp {
  return {
    id: r.id,
    studentId: r.student_id,
    classId: r.class_id,
    missed: JSON.parse(r.missed_json) as MissedLesson[],
    proposed: r.proposed,
    state: r.state as MakeUp["state"],
    given: (JSON.parse(r.given_json) as { by: string; at: string; note?: string }[]).map((g) => ({ ...g, at: new Date(g.at) })),
    askedAt: new Date(r.asked_at),
    ...(r.ordered !== null ? { ordered: r.ordered } : {}),
    ...(r.decided_by !== null ? { decidedBy: r.decided_by } : {}),
    ...(r.decided_at !== null ? { decidedAt: new Date(r.decided_at) } : {}),
    ...(r.reminded_at !== null ? { remindedAt: new Date(r.reminded_at) } : {}),
  };
}

/** Pack table `p_linglot_makeups`. */
export class MakeUpStore {
  constructor(private readonly o: { db: Db; clock: Pick<Clock, "now"> }) {}

  private at(): string {
    return this.o.clock.now().toISOString();
  }

  /** A proposal for these missed lessons; the one already made when the same last lesson was proposed before (`created: false`). */
  propose(p: { studentId: string; classId: string; missed: MissedLesson[]; proposed: number }): { makeUp: MakeUp; created: boolean } {
    const last = p.missed.at(-1)?.sessionId ?? "";
    const id = randomUUID();
    const created =
      this.o.db
        .prepare("INSERT INTO p_linglot_makeups (id, student_id, class_id, last_session_id, missed_json, proposed, asked_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
        .run(id, p.studentId, p.classId, last, JSON.stringify(p.missed), p.proposed, this.at()).changes > 0;
    const r = this.o.db.prepare("SELECT * FROM p_linglot_makeups WHERE student_id = ? AND last_session_id = ?").get(p.studentId, last) as Row;
    return { makeUp: toMakeUp(r), created };
  }

  get(id: string): MakeUp | undefined {
    const r = this.o.db.prepare("SELECT * FROM p_linglot_makeups WHERE id = ?").get(id) as Row | undefined;
    return r ? toMakeUp(r) : undefined;
  }

  /** The management's order: this many lessons; 0 declines. Undefined when it was decided before or is unknown. */
  order(id: string, lessons: number, by: string): MakeUp | undefined {
    const changed = this.o.db
      .prepare("UPDATE p_linglot_makeups SET state = ?, ordered = ?, decided_by = ?, decided_at = ? WHERE id = ? AND state = 'asked'")
      .run(lessons > 0 ? "ordered" : "declined", lessons, by, this.at(), id).changes;
    return changed > 0 ? this.get(id) : undefined;
  }

  /** One lesson was given; the make-up is done once the ordered number is reached. Undefined when nothing is open. */
  gave(id: string, by: string, note?: string): MakeUp | undefined {
    const m = this.get(id);
    if (m?.state !== "ordered") return undefined;
    const given = [...m.given, { by, at: this.o.clock.now(), ...(note !== undefined ? { note } : {}) }];
    this.o.db.prepare("UPDATE p_linglot_makeups SET given_json = ?, state = ? WHERE id = ?").run(JSON.stringify(given), given.length >= (m.ordered ?? 1) ? "done" : "ordered", id);
    return this.get(id);
  }

  reminded(id: string): void {
    this.o.db.prepare("UPDATE p_linglot_makeups SET reminded_at = ? WHERE id = ?").run(this.at(), id);
  }

  /** Every make-up of a student, in any state, oldest first. */
  ofStudent(studentId: string): MakeUp[] {
    return (this.o.db.prepare("SELECT * FROM p_linglot_makeups WHERE student_id = ? ORDER BY asked_at, id").all(studentId) as Row[]).map(toMakeUp);
  }

  /** Make-ups in this state, oldest first; of one class when given. */
  list(o: { state: MakeUp["state"]; classId?: string }): MakeUp[] {
    return (this.o.db.prepare("SELECT * FROM p_linglot_makeups WHERE state = ? AND (? IS NULL OR class_id = ?) ORDER BY asked_at, id").all(o.state, o.classId ?? null, o.classId ?? null) as Row[]).map(toMakeUp);
  }
}
