import type { Clock, Db } from "@linglot/core";
import type { LinglotEmit } from "./events.js";
import { toFact, type LapseFact, type LapseKind, type LapseRow } from "./lapses.js";

export type LapseDecision = "confirmed" | "dismissed";
export type LapseState = "pending" | LapseDecision;

/** A lapse fact with BQL's decision on it (pending while there is none). Never an amount (feature architecture §1.7). */
export type LapseEntry = LapseFact & { state: LapseState; decidedBy?: string; decidedAt?: Date; reason?: string };

type DecisionRow = { fact_id: string; decision: string; reason: string; by: string; at: string };

/**
 * BQL's decisions on the lapse facts (`p_linglot_lapse_decisions`): each fact is confirmed or dismissed with a reason, or
 * stays pending. The facts themselves stay as `LapseLog` recorded them. Shadow facts are never listed.
 */
export class LapseDecisions {
  private readonly db: Db;
  private readonly clock: Pick<Clock, "now">;
  private readonly emit: LinglotEmit;

  constructor(o: { db: Db; clock: Pick<Clock, "now">; emit: LinglotEmit }) {
    this.db = o.db;
    this.clock = o.clock;
    this.emit = o.emit;
  }

  /**
   * Records BQL's decision and emits `lapse.decided`. A later decision replaces an earlier one (BQL changed their mind);
   * the same decision twice changes nothing. Refused for an unknown or shadow fact.
   */
  decide(factId: string, d: LapseDecision, by: string, reason = ""): void {
    const fact = this.db.prepare("SELECT shadow FROM p_linglot_lapses WHERE id = ?").get(factId) as { shadow: number } | undefined;
    if (!fact) throw new RangeError(`No lapse fact ${factId}`);
    if (fact.shadow === 1) throw new RangeError(`Lapse fact ${factId} was seen in trial mode and is never decided`);
    const prev = this.db.prepare("SELECT * FROM p_linglot_lapse_decisions WHERE fact_id = ?").get(factId) as DecisionRow | undefined;
    if (prev?.decision === d && prev.reason === reason) return;
    this.db
      .prepare(
        `INSERT INTO p_linglot_lapse_decisions (fact_id, decision, reason, "by", at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (fact_id) DO UPDATE SET decision = excluded.decision, reason = excluded.reason, "by" = excluded."by", at = excluded.at`,
      )
      .run(factId, d, reason, by, this.clock.now().toISOString());
    this.emit("lapse.decided", { factId, decision: d, by });
  }

  /**
   * Real (non-shadow) facts observed in [since, until), oldest first, with their decision; filtered by person, kind and
   * state when given.
   */
  list(o: { since: Date; until?: Date; personId?: string; classId?: string; kind?: LapseKind; state?: LapseState }): LapseEntry[] {
    const rows = this.db
      .prepare(
        `SELECT l.*, d.decision AS d_decision, d.reason AS d_reason, d."by" AS d_by, d.at AS d_at
           FROM p_linglot_lapses l LEFT JOIN p_linglot_lapse_decisions d ON d.fact_id = l.id
          WHERE l.shadow = 0 AND l.observed_at >= ? AND l.observed_at < ?
          ORDER BY l.observed_at, l.rowid`,
      )
      .all(o.since.toISOString(), o.until?.toISOString() ?? "9999-12-31T23:59:59.999Z") as (LapseRow & { d_decision: string | null; d_reason: string | null; d_by: string | null; d_at: string | null })[];
    const out: LapseEntry[] = [];
    for (const r of rows) {
      const fact = toFact(r);
      const state: LapseState = r.d_decision === "confirmed" || r.d_decision === "dismissed" ? r.d_decision : "pending";
      if (o.personId !== undefined && fact.personId !== o.personId) continue;
      if (o.classId !== undefined && fact.classId !== o.classId) continue;
      if (o.kind !== undefined && fact.kind !== o.kind) continue;
      if (o.state !== undefined && state !== o.state) continue;
      const e: LapseEntry = { ...fact, state };
      if (r.d_by !== null) e.decidedBy = r.d_by;
      if (r.d_at !== null) e.decidedAt = new Date(r.d_at);
      if (r.d_reason !== null && r.d_reason !== "") e.reason = r.d_reason;
      out.push(e);
    }
    return out;
  }
}
