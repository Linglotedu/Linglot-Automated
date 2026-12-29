import type { Clock, Db } from "@linglot/core";
import type { Disagreement, Grading, GradingStore } from "./gradings.js";

/**
 * How well the bot marks: per level, how often the teachers left the bot's verdicts as they were. Only shown: the teachers look at every
 * marked page before a family does. Everything here is read from the gradings and the teachers' corrections; nothing is sent.
 */

/** A level's agreement window: the last four weeks. */
const AGREEMENT_DAYS = 28;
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

// --- the agreement of real gradings ----------------------------------------------------------------------------------------

/** The agreement of the work sent to the teachers in the last four weeks, per level. */
export class GradingAccuracy {
  constructor(private readonly o: { db: Db; clock: Pick<Clock, "now">; gradings: GradingStore }) {}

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

/** One level's line: how many item verdicts the teachers kept over four weeks. Numbers only, never a name. */
export function accuracyLine(level: string, a: LevelAgreement | undefined): { vi: string; en: string } {
  if (a === undefined || a.gradings === 0) return { vi: `${level}: 4 tuần qua chưa có bài nào gửi thầy cô.`, en: `${level}: no marked work sent to the teachers in the last four weeks.` };
  if (a.itemAgreement === undefined) return { vi: `${level}: 4 tuần qua chưa có câu nào được chấm.`, en: `${level}: no item graded in the last four weeks.` };
  return {
    vi: `${level}: 4 tuần qua thầy cô giữ nguyên ${pct(a.itemAgreement, "vi")} số câu đã chấm (${a.items} câu).`,
    en: `${level}: the teachers kept ${pct(a.itemAgreement, "en")} of the item verdicts in the last four weeks (${a.items} items).`,
  };
}
