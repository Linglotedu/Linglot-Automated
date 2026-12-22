import type { Bi, Clock, Db } from "@linglot/core";

/**
 * What looks wrong in a class's file (a week number repeated, a date range mistyped, the plan and the statistics tab
 * disagreeing): said once to the class's teachers, with what Vinh thinks it should be. He never corrects a person's cell.
 */
export type SheetProblem = { classId: string; /** What it is, stable while the cell stays as it is: `plan-dates:2026-12-14:13/12 - 20/12`. */ key: string; text: Bi; notedAt: Date; saidAt?: Date };

type Row = { class_id: string; key: string; text_json: string; noted_at: string; said_at: string | null };

const toProblem = (r: Row): SheetProblem => ({
  classId: r.class_id, key: r.key, text: JSON.parse(r.text_json) as Bi, notedAt: new Date(r.noted_at), ...(r.said_at !== null ? { saidAt: new Date(r.said_at) } : {}),
});

/** Pack table `p_linglot_sheet_problems`. Any reader of the file notes; `weekly-plan` says them, the problems of one file together. */
export class SheetProblems {
  constructor(private readonly o: { db: Db; clock: Pick<Clock, "now"> }) {}

  /** False when the same problem was noted before: it is never said twice. */
  note(p: { classId: string; key: string; text: Bi }): boolean {
    return (
      this.o.db
        .prepare("INSERT INTO p_linglot_sheet_problems (class_id, key, text_json, noted_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING")
        .run(p.classId, p.key, JSON.stringify(p.text), this.o.clock.now().toISOString()).changes > 0
    );
  }

  unsaid(classId: string): SheetProblem[] {
    return (this.o.db.prepare("SELECT * FROM p_linglot_sheet_problems WHERE class_id = ? AND said_at IS NULL ORDER BY noted_at, key").all(classId) as Row[]).map(toProblem);
  }

  /** The class has another file now: what looked wrong in the old one is not asked about any more. */
  dropUnsaid(classId: string): void {
    this.o.db.prepare("DELETE FROM p_linglot_sheet_problems WHERE class_id = ? AND said_at IS NULL").run(classId);
  }

  said(classId: string, keys: string[]): void {
    const st = this.o.db.prepare("UPDATE p_linglot_sheet_problems SET said_at = ? WHERE class_id = ? AND key = ? AND said_at IS NULL");
    for (const k of keys) st.run(this.o.clock.now().toISOString(), classId, k);
  }
}
