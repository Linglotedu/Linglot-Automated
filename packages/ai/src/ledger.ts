import { vnDate, vnParts, type Clock, type Db } from "@linglot/core";

type LedgerRow = {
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
  /** As the provider counted them, when it says so. */
  promptTokens?: number;
  cachedTokens?: number;
  /** How long the call took. */
  ms: number;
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
        `INSERT INTO ai_calls (at, feature, tier, provider, model, prompt_id, prompt_version, input_tokens, output_tokens, cost_usd, prompt_tokens, cached_tokens, ms, ok, error, correlation_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(r.at.toISOString(), r.feature, r.tier, r.provider, r.model, r.promptId, r.promptVersion, r.inputTokens, r.outputTokens, r.costUsd, r.promptTokens ?? null, r.cachedTokens ?? null, r.ms, r.ok ? 1 : 0, r.error ?? null, r.correlationId ?? null);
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

  /** How often these providers were asked since `since`, refused calls included. */
  callsSince(since: Date, providers: readonly string[]): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM ai_calls WHERE at >= ? AND provider IN (SELECT value FROM json_each(?))").get(since.toISOString(), JSON.stringify(providers)) as { n: number }).n;
  }

  /** What was spent since `since` (ISO time), by every feature or by one. */
  spentSince(since: string, feature?: string): number {
    const row = (
      feature === undefined
        ? this.db.prepare("SELECT COALESCE(SUM(cost_usd), 0) AS total FROM ai_calls WHERE at >= ?").get(since)
        : this.db.prepare("SELECT COALESCE(SUM(cost_usd), 0) AS total FROM ai_calls WHERE at >= ? AND feature = ?").get(since, feature)
    ) as { total: number };
    return row.total;
  }

  /** What each feature spent since `since`; features without a call are absent. */
  spentByFeatureSince(since: string): Record<string, number> {
    const rows = this.db.prepare("SELECT feature, SUM(cost_usd) AS total FROM ai_calls WHERE at >= ? GROUP BY feature ORDER BY feature").all(since) as { feature: string; total: number }[];
    return Object.fromEntries(rows.map((r) => [r.feature, r.total]));
  }

  alertRaised(period: string): boolean {
    return this.db.prepare("SELECT 1 FROM ai_budget_alerts WHERE period = ?").get(period) !== undefined;
  }

  markAlertRaised(period: string): void {
    this.db.prepare("INSERT OR IGNORE INTO ai_budget_alerts (period, raised_at) VALUES (?, ?)").run(period, this.clock.now().toISOString());
  }
}
