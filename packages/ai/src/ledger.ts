import { vnDate, vnParts, type Clock, type Db } from "@linglot/core";

export type LedgerRow = {
  at: Date;
  feature: string;
  tier: string;
  provider: string;
  model: string;
  promptId: string;
  promptVersion: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  ok: boolean;
  error?: string;
  correlationId?: string;
};

export type Period = { key: string; since: string };

/** The cost ledger (`ai_calls`) and the record of which budget warnings were already raised. */
export class Ledger {
  constructor(
    private readonly db: Db,
    private readonly clock: Pick<Clock, "now">,
  ) {}

  record(r: LedgerRow): void {
    this.db
      .prepare(
        `INSERT INTO ai_calls (at, feature, tier, provider, model, prompt_id, prompt_version, input_tokens, output_tokens, cost_usd, ok, error, correlation_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(r.at.toISOString(), r.feature, r.tier, r.provider, r.model, r.promptId, r.promptVersion, r.inputTokens, r.outputTokens, r.costUsd, r.ok ? 1 : 0, r.error ?? null, r.correlationId ?? null);
  }

  /** The current Vietnam day and month. */
  periods(): { day: Period; month: Period } {
    const now = this.clock.now();
    const p = vnParts(now);
    const pad = (n: number): string => String(n).padStart(2, "0");
    return {
      day: { key: `day:${p.y}-${pad(p.m)}-${pad(p.d)}`, since: vnDate(p.y, p.m, p.d).toISOString() },
      month: { key: `month:${p.y}-${pad(p.m)}`, since: vnDate(p.y, p.m, 1).toISOString() },
    };
  }

  spentSince(since: string): number {
    const row = this.db.prepare("SELECT COALESCE(SUM(cost_usd), 0) AS total FROM ai_calls WHERE at >= ?").get(since) as { total: number };
    return row.total;
  }

  alertRaised(period: string): boolean {
    return this.db.prepare("SELECT 1 FROM ai_budget_alerts WHERE period = ?").get(period) !== undefined;
  }

  markAlertRaised(period: string): void {
    this.db.prepare("INSERT OR IGNORE INTO ai_budget_alerts (period, raised_at) VALUES (?, ?)").run(period, this.clock.now().toISOString());
  }
}
