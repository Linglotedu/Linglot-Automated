import type { Clock, Db } from "@linglot/core";

export type ExamKind = "midterm" | "final";

/**
 * When a class sits an exam, as the plan in its file or a teacher said. Teachers move exams, so the latest word counts;
 * with none, the session numbers in the settings are only the first guess (requirements §12, the owner's addition).
 */
export type Exam = { classId: string; cycle: number; kind: ExamKind; /** yyyy-mm-dd */ date: string; /** The session number in the cycle, when known. */ n?: number; source: "plan" | "teacher"; by: string; at: Date };

type Row = { class_id: string; cycle: number; kind: string; date: string; n: number | null; source: string; set_by: string; set_at: string };

const toExam = (r: Row): Exam => ({
  classId: r.class_id, cycle: r.cycle, kind: r.kind as ExamKind, date: r.date, source: r.source as Exam["source"], by: r.set_by, at: new Date(r.set_at), ...(r.n !== null ? { n: r.n } : {}),
});

/** Pack table `p_linglot_exams`: one date per class, course and exam. The plan reader (T2) and the exam reminders (T9) share it. */
export class ExamStore {
  constructor(private readonly o: { db: Db; clock: Pick<Clock, "now"> }) {}

  /** Records the date; false when it was already that date (who said it first stays). */
  set(e: Omit<Exam, "at">): boolean {
    const before = this.of(e.classId, e.cycle, e.kind);
    if (before?.date === e.date && before.n === e.n) return false;
    this.o.db
      .prepare(
        `INSERT INTO p_linglot_exams (class_id, cycle, kind, date, n, source, set_by, set_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (class_id, cycle, kind) DO UPDATE SET date = excluded.date, n = excluded.n, source = excluded.source, set_by = excluded.set_by, set_at = excluded.set_at`,
      )
      .run(e.classId, e.cycle, e.kind, e.date, e.n ?? null, e.source, e.by, this.o.clock.now().toISOString());
    return true;
  }

  of(classId: string, cycle: number, kind: ExamKind): Exam | undefined {
    const r = this.o.db.prepare("SELECT * FROM p_linglot_exams WHERE class_id = ? AND cycle = ? AND kind = ?").get(classId, cycle, kind) as Row | undefined;
    return r ? toExam(r) : undefined;
  }
}
