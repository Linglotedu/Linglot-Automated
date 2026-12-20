import type { Clock, Db } from "@linglot/core";

/** Where results students get on a site come from: K12 (TAK12), or the LINGLOT web page (Shadowing, written summaries). */
export type ImportSource = "k12" | "web";

/** One class's results of a week as somebody sent them. `complete`: the whole class list was there, so a missing name means "not done". */
export type ResultImport = { classId: string; isoWeek: string; source: ImportSource; by: string; at: Date; rows: number; unplaced: string[]; late: number; complete: boolean };

type Row = { class_id: string; iso_week: string; source: string; by: string; at: string; rows_read: number; unplaced_json: string; late: number; complete: number };

/** Pack table `p_linglot_imports`: the latest import of each class, week and source (the marks themselves are in `scores`). */
export class ImportStore {
  constructor(private readonly o: { db: Db; clock: Pick<Clock, "now"> }) {}

  record(i: Omit<ResultImport, "at"> & { at?: Date }): void {
    this.o.db
      .prepare(
        `INSERT INTO p_linglot_imports (class_id, iso_week, source, "by", at, rows_read, unplaced_json, late, complete) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (class_id, iso_week, source) DO UPDATE SET "by" = excluded."by", at = excluded.at, rows_read = excluded.rows_read,
           unplaced_json = excluded.unplaced_json, late = excluded.late, complete = max(complete, excluded.complete)`,
      )
      .run(i.classId, i.isoWeek, i.source, i.by, (i.at ?? this.o.clock.now()).toISOString(), i.rows, JSON.stringify(i.unplaced), i.late, i.complete ? 1 : 0);
  }

  of(classId: string, isoWeek: string, source: ImportSource): ResultImport | undefined {
    const r = this.o.db.prepare("SELECT * FROM p_linglot_imports WHERE class_id = ? AND iso_week = ? AND source = ?").get(classId, isoWeek, source) as Row | undefined;
    if (!r) return undefined;
    return { classId: r.class_id, isoWeek: r.iso_week, source: r.source as ImportSource, by: r.by, at: new Date(r.at), rows: r.rows_read, unplaced: JSON.parse(r.unplaced_json) as string[], late: r.late, complete: r.complete === 1 };
  }

  /** True once the class's whole list for the week was sent: a student not on it did not do the work. Otherwise a blank means "nobody sent it yet". */
  isComplete(classId: string, isoWeek: string, source: ImportSource): boolean {
    return this.of(classId, isoWeek, source)?.complete === true;
  }
}
