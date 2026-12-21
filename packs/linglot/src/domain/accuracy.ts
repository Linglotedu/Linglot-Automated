import type { Clock, Db } from "@linglot/core";
import type { Disagreement, Grading, GradingStore } from "./gradings.js";

/**
 * How well the bot marks: per level, how often the teachers left the bot's verdicts as they were, and the eval set's result
 * when it was run. Only shown: the teachers look at every marked page before a family does. Everything here is read from
 * the gradings, the teachers' corrections and the eval results; nothing is sent.
 */

/** A level's agreement window: the last four weeks. */
export const AGREEMENT_DAYS = 28;
const EPS = 1e-9;
const DAY_MS = 86_400_000;

/** One grading as the agreement counts it: the items the bot itself marked right or wrong (not unsure or excluded ones). */
export type AgreementGrading = { id: string; level?: string; itemsGraded: number };

export type LevelAgreement = {
  level: string;
  gradings: number;
  /** Items the bot graded, and those the teachers left as graded. */
  items: number;
  itemsKept: number;
  /** itemsKept ÷ items; undefined when no item was graded. */
  itemAgreement?: number;
};

const ratio = (a: number, b: number): number | undefined => (b === 0 ? undefined : a / b);

/**
 * Agreement per level from fixed lists (pure). Item agreement: items the bot graded right or wrong, less those the GV
 * changed (an item disagreement whose bot verdict was right or wrong), over items the bot graded. A disagreement of a grading that is not
 * in the list is ignored; levels in name order, a grading with no level under "?".
 */
export function agreementOf(gradings: readonly AgreementGrading[], disagreements: readonly Disagreement[]): LevelAgreement[] {
  const byId = new Map(gradings.map((g) => [g.id, g]));
  const changed = new Map<string, number>();
  for (const d of disagreements) {
    const g = byId.get(d.gradingId);
    if (g === undefined || d.kind !== "item") continue;
    if (d.botVerdict !== "right" && d.botVerdict !== "wrong") continue;
    changed.set(g.id, (changed.get(g.id) ?? 0) + 1);
  }
  const levels = new Map<string, AgreementGrading[]>();
  for (const g of gradings) levels.set(g.level ?? "?", [...(levels.get(g.level ?? "?") ?? []), g]);
  return [...levels]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([level, gs]) => {
      const items = gs.reduce((n, g) => n + g.itemsGraded, 0);
      const itemsKept = gs.reduce((n, g) => n + Math.max(0, g.itemsGraded - (changed.get(g.id) ?? 0)), 0);
      const itemAgreement = ratio(itemsKept, items);
      return { level, gradings: gs.length, items, itemsKept, ...(itemAgreement !== undefined ? { itemAgreement } : {}) };
    });
}

/** Items of a grading the bot itself marked right or wrong (its first verdict, before any decision of a teacher). */
export function botGradedItems(g: Pick<Grading, "pages">): number {
  return g.pages.reduce((n, p) => n + p.items.filter((i) => (i.bot ?? i.verdict) === "right" || (i.bot ?? i.verdict) === "wrong").length, 0);
}

// --- the eval set ----------------------------------------------------------------------------------------

/** One level's result on the eval set (D-5), written by `grading-eval` on the machine. */
export type EvalResult = {
  level: string;
  /** Pages graded in the eval. */
  pages: number;
  /** Items the bot graded right or wrong, and those that matched the GV's marks. */
  items: number;
  itemsAgreed: number;
  runAt: Date;
};

type EvalRow = { level: string; pages: number; items: number; items_agreed: number; run_at: string };

/** The latest eval result of each level (pack table `p_linglot_grading_eval`); `grading-eval` replaces a level's row. */
export class EvalResults {
  constructor(private readonly db: Db) {}

  of(level: string): EvalResult | undefined {
    const r = this.db.prepare("SELECT * FROM p_linglot_grading_eval WHERE level = ?").get(level) as EvalRow | undefined;
    return r === undefined ? undefined : toEval(r);
  }

  all(): EvalResult[] {
    return (this.db.prepare("SELECT * FROM p_linglot_grading_eval ORDER BY level").all() as EvalRow[]).map(toEval);
  }

  /** Writes each level's result, replacing that level's earlier one (other levels are kept). */
  record(results: readonly EvalResult[]): void {
    // The two score columns are no longer measured; the released table keeps them.
    const put = this.db.prepare(
      `INSERT INTO p_linglot_grading_eval (level, pages, items, items_agreed, scored, scores_agreed, run_at) VALUES (?, ?, ?, ?, 0, 0, ?)
       ON CONFLICT (level) DO UPDATE SET pages = excluded.pages, items = excluded.items, items_agreed = excluded.items_agreed,
         scored = excluded.scored, scores_agreed = excluded.scores_agreed, run_at = excluded.run_at`,
    );
    this.db.transaction(() => {
      for (const r of results) put.run(r.level, r.pages, r.items, r.itemsAgreed, r.runAt.toISOString());
    })();
  }
}

const toEval = (r: EvalRow): EvalResult => ({ level: r.level, pages: r.pages, items: r.items, itemsAgreed: r.items_agreed, runAt: new Date(r.run_at) });

// --- the agreement of real gradings ----------------------------------------------------------------------------------------

/** The agreement of the work sent to the teachers in the last four weeks, per level. */
export class GradingAccuracy {
  readonly evals: EvalResults;

  constructor(private readonly o: { db: Db; clock: Pick<Clock, "now">; gradings: GradingStore }) {
    this.evals = new EvalResults(o.db);
  }

  /** Per level, over the `AGREEMENT_DAYS` before now. */
  levels(now: Date = this.o.clock.now()): LevelAgreement[] {
    const since = new Date(now.getTime() - AGREEMENT_DAYS * DAY_MS);
    const rows = this.o.db
      .prepare("SELECT id FROM p_linglot_gradings WHERE state IN ('sent', 'approved', 'returned') AND approved_at >= ? AND approved_at <= ? ORDER BY created_at, rowid")
      .all(since.toISOString(), now.toISOString()) as { id: string }[];
    const list = rows.flatMap(({ id }): AgreementGrading[] => {
      const g = this.o.gradings.get(id);
      return g === undefined ? [] : [{ id, ...(g.level !== undefined ? { level: g.level } : {}), itemsGraded: botGradedItems(g) }];
    });
    return agreementOf(list, this.o.gradings.disagreements({ since: new Date(since.getTime() - AGREEMENT_DAYS * DAY_MS) }));
  }
}

// --- what people read --------------------------------------------------------------------------------------------------------

const pct = (x: number, lang: "vi" | "en"): string => {
  const t = (Math.floor(x * 1000 + EPS) / 10).toFixed(1);
  return `${lang === "vi" ? t.replace(".", ",") : t} %`;
};
const ddmm = (d: Date): string => {
  const v = new Date(d.getTime() + 7 * 3_600_000);
  return `${String(v.getUTCDate()).padStart(2, "0")}/${String(v.getUTCMonth() + 1).padStart(2, "0")}`;
};

/** The eval set's result of a level in a few words; undefined when it was not run. */
export function evalText(r: EvalResult | undefined): { vi: string; en: string } | undefined {
  if (r === undefined) return undefined;
  const got = r.items === 0 ? { vi: "không câu nào chấm được", en: "no item graded" } : { vi: `khớp ${pct(r.itemsAgreed / r.items, "vi")} số câu`, en: `${pct(r.itemsAgreed / r.items, "en")} of items agreed` };
  return { vi: `bộ chấm thử ${got.vi} (${r.pages} trang, ngày ${ddmm(r.runAt)})`, en: `eval set: ${got.en} (${r.pages} pages, on ${ddmm(r.runAt)})` };
}

/** One level's line: how many item verdicts the teachers kept over four weeks, and the eval set's result. Numbers only, never a name. */
export function accuracyLine(level: string, a: LevelAgreement | undefined, r: EvalResult | undefined): { vi: string; en: string } {
  const vi: string[] = [];
  const en: string[] = [];
  if (a === undefined || a.gradings === 0) {
    vi.push("4 tuần qua chưa có bài nào gửi thầy cô");
    en.push("no marked work sent to the teachers in the last four weeks");
  } else if (a.itemAgreement === undefined) {
    vi.push("4 tuần qua chưa có câu nào được chấm");
    en.push("no item graded in the last four weeks");
  } else {
    vi.push(`4 tuần qua thầy cô giữ nguyên ${pct(a.itemAgreement, "vi")} số câu đã chấm (${a.items} câu)`);
    en.push(`the teachers kept ${pct(a.itemAgreement, "en")} of the item verdicts in the last four weeks (${a.items} items)`);
  }
  const ev = evalText(r);
  if (ev) {
    vi.push(ev.vi);
    en.push(ev.en);
  }
  return { vi: `${level}: ${vi.join("; ")}.`, en: `${level}: ${en.join("; ")}.` };
}
