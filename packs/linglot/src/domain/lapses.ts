import { randomUUID } from "node:crypto";
import type { Clock, Db } from "@linglot/core";
import type { LinglotEmit } from "./events.js";

/** What BQL is told about a step done late or not at all. A fact only: never an amount (feature architecture §1.7). */
export type LapseFact = {
  id: string;
  personId: string;
  classId?: string;
  /** The article and what happened, e.g. "Điều 22: Gửi link Zoom muộn". */
  rule: string;
  /** What the fact is about (a session id, a week); one fact per rule, person and subject. */
  subjectKey: string;
  evidence: string;
  /** The bot did the step in the person's place. */
  coveredByBot: boolean;
  /** Seen while the feature ran in shadow mode. */
  shadow: boolean;
  observedAt: Date;
};

type LapseRow = {
  id: string;
  person_id: string;
  class_id: string | null;
  rule: string;
  subject_key: string;
  evidence: string;
  covered_by_bot: number;
  shadow: number;
  observed_at: string;
};

function toFact(r: LapseRow): LapseFact {
  const f: LapseFact = {
    id: r.id,
    personId: r.person_id,
    rule: r.rule,
    subjectKey: r.subject_key,
    evidence: r.evidence,
    coveredByBot: r.covered_by_bot === 1,
    shadow: r.shadow === 1,
    observedAt: new Date(r.observed_at),
  };
  if (r.class_id !== null) f.classId = r.class_id;
  return f;
}

/** Facts for BQL (pack table `p_linglot_lapses`). The ledger and the decisions are Phase 4; this only records. */
export class LapseLog {
  private readonly db: Db;
  private readonly clock: Pick<Clock, "now">;
  private readonly emit: LinglotEmit;

  constructor(o: { db: Db; clock: Pick<Clock, "now">; emit: LinglotEmit }) {
    this.db = o.db;
    this.clock = o.clock;
    this.emit = o.emit;
  }

  /** Records the fact and emits `lapse.observed`; false (and nothing emitted) when the rule, person and subject are already there. */
  observe(f: { personId: string; classId?: string; rule: string; subjectKey: string; evidence: string; coveredByBot: boolean; shadow: boolean }): boolean {
    const added = this.db
      .prepare(
        "INSERT INTO p_linglot_lapses (id, person_id, class_id, rule, subject_key, evidence, covered_by_bot, shadow, observed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
      )
      .run(randomUUID(), f.personId, f.classId ?? null, f.rule, f.subjectKey, f.evidence, f.coveredByBot ? 1 : 0, f.shadow ? 1 : 0, this.clock.now().toISOString()).changes;
    if (added === 0) return false;
    this.emit("lapse.observed", {
      personId: f.personId,
      ...(f.classId === undefined ? {} : { classId: f.classId }),
      rule: f.rule,
      subjectKey: f.subjectKey,
      coveredByBot: f.coveredByBot,
      shadow: f.shadow,
    });
    return true;
  }

  /** Adds a sentence to the evidence of a recorded fact (a late step done after all); false when there is no such fact. */
  addEvidence(f: { rule: string; personId: string; subjectKey: string }, more: string): boolean {
    return (
      this.db
        .prepare("UPDATE p_linglot_lapses SET evidence = CASE WHEN evidence = '' THEN ? ELSE evidence || '. ' || ? END WHERE rule = ? AND person_id = ? AND subject_key = ?")
        .run(more, more, f.rule, f.personId, f.subjectKey).changes > 0
    );
  }

  /** Facts observed at or after `d`, oldest first; shadow facts only with `includeShadow`. */
  since(d: Date, o: { includeShadow?: boolean } = {}): LapseFact[] {
    const rows = this.db
      .prepare(`SELECT * FROM p_linglot_lapses WHERE observed_at >= ?${o.includeShadow ? "" : " AND shadow = 0"} ORDER BY observed_at, rowid`)
      .all(d.toISOString()) as LapseRow[];
    return rows.map(toFact);
  }
}
