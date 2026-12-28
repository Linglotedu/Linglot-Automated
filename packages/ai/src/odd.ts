/**
 * One first-choice model that is down, odd or suddenly dear, read from the call records. The alarms of the gateway speak of a whole
 * account; a model whose backup covers for it would go unseen.
 */
import type { Db, Tier } from "@linglot/core";

/** One try of a model, as the ledger kept it. */
export type Call = { at: number; provider: string; model: string; promptId: string; ok: boolean; error: string | null; ms: number; costUsd: number; inputTokens: number; outputTokens: number };

/** Who answered in the first choice's place lately, and how often. */
type Cover = { name: string; times: number } | undefined;

export type Finding =
  | { kind: "down"; since: number; cover: Cover }
  | { kind: "odd"; bad: number; of: number; cover: Cover }
  /** USD per 100 calls. */
  | { kind: "dear"; was: number; is: number };

const DAY_MS = 24 * 3_600_000;
/** How far back the rules look: the last day against the fourteen before it. */
const LOOK_BACK_MS = 15 * DAY_MS;
const DOWN_MS = 30 * 60_000;
/** An answer quicker than this is never too slow. */
export const SLOW_MS = 15_000;
/** Refused, gone (they have their own message) or only busy: not the model acting strangely. */
const NOT_ITS_OWN = /HTTP (?:401|402|403|404|429)\b/u;

export function recentCalls(db: Db, tier: Tier, now: number): Call[] {
  const rows = db
    .prepare(
      `SELECT at, provider, model, prompt_id AS promptId, ok, error, COALESCE(ms, 0) AS ms, cost_usd AS costUsd, input_tokens AS inputTokens, output_tokens AS outputTokens
       FROM ai_calls WHERE at >= ? AND tier = ? ORDER BY at, id`,
    )
    .all(new Date(now - LOOK_BACK_MS).toISOString(), tier) as (Omit<Call, "at" | "ok"> & { at: string; ok: number })[];
  return rows.map((r) => ({ ...r, at: Date.parse(r.at), ok: r.ok === 1 }));
}

function coverIn(calls: readonly Call[], model: string): Cover {
  const others = calls.filter((c) => c.ok && c.model !== model);
  const last = others.at(-1);
  return last && { name: last.provider, times: others.length };
}

/** The mean time and cost of the model's good calls before the last day, by prompt. Means: a median of a few calls gave a false alarm. */
function meansBefore(calls: readonly Call[], model: string, now: number): Map<string, { n: number; ms: number; cost: number }> {
  const sums = new Map<string, { n: number; ms: number; cost: number }>();
  for (const c of calls) {
    if (!c.ok || c.model !== model || c.at >= now - DAY_MS) continue;
    const s = sums.get(c.promptId) ?? { n: 0, ms: 0, cost: 0 };
    sums.set(c.promptId, { n: s.n + 1, ms: s.ms + c.ms, cost: s.cost + c.costUsd });
  }
  return new Map([...sums].map(([id, s]) => [id, { n: s.n, ms: s.ms / s.n, cost: s.cost / s.n }]));
}

/**
 * No good answer for half an hour and three calls. Counted on every model's rows: a call the breaker skipped leaves none of the first
 * choice, only what the backup answered.
 */
function down(calls: readonly Call[], model: string, now: number): Finding | undefined {
  const lastGood = calls.findLastIndex((c) => c.ok && c.model === model);
  const from = lastGood === -1 ? calls.findIndex((c) => c.model === model) : lastGood + 1;
  const after = from === -1 ? [] : calls.slice(from);
  const first = after[0];
  // A call that fell back has a row of each model, so the two are not added up.
  const made = Math.max(after.filter((c) => c.ok).length, after.filter((c) => c.model === model).length);
  return first !== undefined && now - first.at >= DOWN_MS && made >= 3 ? { kind: "down", since: first.at, cover: coverIn(after, model) } : undefined;
}

/**
 * The newest answer of the last day was bad, and so were at least four of the last twenty. Four failures in a row are no strangeness
 * but an outage, which `down` tells: one outage, one message.
 */
function odd(calls: readonly Call[], model: string, now: number): Finding | undefined {
  const means = meansBefore(calls, model, now);
  const isBad = (c: Call): boolean => {
    if (!c.ok) return !NOT_ITS_OWN.test(c.error ?? "");
    const usual = means.get(c.promptId)?.ms;
    return usual !== undefined && c.ms >= SLOW_MS && (c.ms >= 4 * usual || (usual < 20_000 && c.ms >= 60_000));
  };
  const recent = calls.filter((c) => c.model === model && c.at >= now - DAY_MS).slice(-20);
  const newest = recent.at(-1);
  const bad = recent.filter(isBad).length;
  return newest !== undefined && isBad(newest) && bad >= 4 && recent.slice(-4).some((c) => c.ok) ? { kind: "odd", bad, of: recent.length, cover: coverIn(calls.filter((c) => c.at >= recent[0]!.at), model) } : undefined;
}

/** The good calls of the last day cost twice what the same prompts cost before, or what the price in the settings says. */
function dear(calls: readonly Call[], model: string, now: number, price: (inputTokens: number, outputTokens: number) => number): Finding | undefined {
  const good = calls.filter((c) => c.ok && c.model === model && c.at >= now - DAY_MS);
  if (good.length < 20) return undefined;
  const means = meansBefore(calls, model, now);
  let is = 0;
  let should = 0;
  for (const c of good) {
    const before = means.get(c.promptId);
    is += c.costUsd;
    should += before !== undefined && before.n >= 30 ? before.cost : price(c.inputTokens, c.outputTokens);
  }
  return should > 0 && is >= 2 * should ? { kind: "dear", was: (should / good.length) * 100, is: (is / good.length) * 100 } : undefined;
}

/** What is wrong with `model`, the first choice of the kind of work these calls (oldest first) are of. */
export function findings(calls: readonly Call[], model: string, now: number, price: (inputTokens: number, outputTokens: number) => number): Finding[] {
  return [down(calls, model, now), odd(calls, model, now), dear(calls, model, now, price)].filter((f) => f !== undefined);
}
