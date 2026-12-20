import type { Clock, Db } from "@linglot/core";
import type { Disagreement, Grading, GradingStore, GvRotation } from "./gradings.js";
import type { ScoreStore } from "./scores.js";

/**
 * How well the bot grades (feature design §5.1 "Accuracy loop"; Phase 3 plan, Task 9): per level, how often the GV left the
 * bot's verdicts and scores as they were, and the eval set's result that decides whether a level's grading may reach the
 * GV at all (the level gate). Everything here is read from the gradings, the GV's disagreements, the GV's own scores of
 * the rotation student and the eval results; nothing is sent.
 */

/** A level's agreement window: the last four weeks. */
export const AGREEMENT_DAYS = 28;
/** The §5.1 gate: items the GV left ≥ 97 %, scores within ±0.25 on ≥ 95 %, over four weeks. Reported only (T-7). */
export const REVIEW_GATE = { items: 0.97, scores: 0.95 } as const;
/** A score agrees when it is within this of the bot's first score. */
export const SCORE_TOLERANCE = 0.25;
const EPS = 1e-9;
const DAY_MS = 86_400_000;

/** One grading as the agreement counts it: the bot's first score, the score that was approved, and its items the bot graded. */
export type AgreementGrading = {
  id: string;
  level?: string;
  /** The bot's first score; absent when the bot graded no item. */
  botScore?: number;
  /** The score approved (or the GV's own score of the rotation student); absent when there is none to compare. */
  finalScore?: number;
  /** Items the bot itself marked right or wrong (unsure and excluded items are not the bot's verdicts). */
  itemsGraded: number;
  /** True for the rotation student's work: compared by score only (the GV graded it by hand, item by item unseen). */
  rotation?: boolean;
};

export type LevelAgreement = {
  level: string;
  gradings: number;
  /** Items the bot graded, and those the GV left as graded. */
  items: number;
  itemsKept: number;
  /** itemsKept ÷ items; undefined when no item was graded. */
  itemAgreement?: number;
  /** Gradings with a bot score and an approved score, and those within ±0.25. */
  scored: number;
  scoresAgreed: number;
  /** scoresAgreed ÷ scored; undefined when none could be compared. */
  scoreAgreement?: number;
  /** Both §5.1 thresholds met (whether the window is full is decided by the caller). */
  meetsReviewGate: boolean;
};

const ratio = (a: number, b: number): number | undefined => (b === 0 ? undefined : a / b);

/**
 * Agreement per level from fixed lists (pure). Item agreement: items the bot graded right or wrong, less those the GV
 * changed (an item disagreement whose bot verdict was right or wrong), over items the bot graded. Score agreement: the
 * share of gradings whose approved score is within ±0.25 of the bot's first score. A disagreement of a grading that is not
 * in the list is ignored; levels in name order, a grading with no level under "?".
 */
export function agreementOf(gradings: readonly AgreementGrading[], disagreements: readonly Disagreement[]): LevelAgreement[] {
  const byId = new Map(gradings.map((g) => [g.id, g]));
  const changed = new Map<string, number>();
  for (const d of disagreements) {
    const g = byId.get(d.gradingId);
    if (g === undefined || g.rotation === true || d.kind !== "item") continue;
    if (d.botVerdict !== "right" && d.botVerdict !== "wrong") continue;
    changed.set(g.id, (changed.get(g.id) ?? 0) + 1);
  }
  const levels = new Map<string, AgreementGrading[]>();
  for (const g of gradings) levels.set(g.level ?? "?", [...(levels.get(g.level ?? "?") ?? []), g]);
  return [...levels]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([level, gs]) => {
      const byItems = gs.filter((g) => g.rotation !== true);
      const items = byItems.reduce((n, g) => n + g.itemsGraded, 0);
      const itemsKept = byItems.reduce((n, g) => n + Math.max(0, g.itemsGraded - (changed.get(g.id) ?? 0)), 0);
      const compared = gs.filter((g) => g.botScore !== undefined && g.finalScore !== undefined);
      const scoresAgreed = compared.filter((g) => Math.abs((g.finalScore as number) - (g.botScore as number)) <= SCORE_TOLERANCE + EPS).length;
      const itemAgreement = ratio(itemsKept, items);
      const scoreAgreement = ratio(scoresAgreed, compared.length);
      const a: LevelAgreement = {
        level,
        gradings: gs.length,
        items,
        itemsKept,
        scored: compared.length,
        scoresAgreed,
        meetsReviewGate: itemAgreement !== undefined && scoreAgreement !== undefined && itemAgreement >= REVIEW_GATE.items - EPS && scoreAgreement >= REVIEW_GATE.scores - EPS,
      };
      if (itemAgreement !== undefined) a.itemAgreement = itemAgreement;
      if (scoreAgreement !== undefined) a.scoreAgreement = scoreAgreement;
      return a;
    });
}

/** Items of a grading the bot itself marked right or wrong (its first verdict, before any GV decision or "ok hết"). */
export function botGradedItems(g: Pick<Grading, "pages">): number {
  return g.pages.reduce((n, p) => n + p.items.filter((i) => (i.bot ?? i.verdict) === "right" || (i.bot ?? i.verdict) === "wrong").length, 0);
}

// --- the eval set and the level gate ----------------------------------------------------------------------------------------

/** One level's result on the eval set (D-5), written by `grading-eval` on the machine. */
export type EvalResult = {
  level: string;
  /** Pages graded in the eval. */
  pages: number;
  /** Items the bot graded right or wrong, and those that matched the GV's marks. */
  items: number;
  itemsAgreed: number;
  /** Pages with a bot score and the GV's score, and those within ±0.25. */
  scored: number;
  scoresAgreed: number;
  runAt: Date;
};

/** The thresholds a level's eval result must reach (settings `grading.gate`). */
export type EvalGate = { evalItems: number; evalPages: number };

/** True when the eval result gives item agreement ≥ `evalItems` on ≥ `evalPages` pages (pure). */
export function evalPasses(r: EvalResult | undefined, g: EvalGate): boolean {
  if (r === undefined || r.pages < g.evalPages || r.items === 0) return false;
  return r.itemsAgreed / r.items >= g.evalItems - EPS;
}

type EvalRow = { level: string; pages: number; items: number; items_agreed: number; scored: number; scores_agreed: number; run_at: string };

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
    const put = this.db.prepare(
      `INSERT INTO p_linglot_grading_eval (level, pages, items, items_agreed, scored, scores_agreed, run_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (level) DO UPDATE SET pages = excluded.pages, items = excluded.items, items_agreed = excluded.items_agreed,
         scored = excluded.scored, scores_agreed = excluded.scores_agreed, run_at = excluded.run_at`,
    );
    this.db.transaction(() => {
      for (const r of results) put.run(r.level, r.pages, r.items, r.itemsAgreed, r.scored, r.scoresAgreed, r.runAt.toISOString());
    })();
  }
}

const toEval = (r: EvalRow): EvalResult => ({ level: r.level, pages: r.pages, items: r.items, itemsAgreed: r.items_agreed, scored: r.scored, scoresAgreed: r.scores_agreed, runAt: new Date(r.run_at) });

// --- the agreement of real gradings ----------------------------------------------------------------------------------------

/** A level's agreement over the last four weeks, and whether the window is full (the level's first approval is that old). */
export type LevelAccuracy = LevelAgreement & { windowFull: boolean; reviewGateReached: boolean };

/**
 * The agreement of the gradings approved in the last four weeks (and of the rotation student's work, held for the GV,
 * against the GV's own score through `scores.enter`), per level.
 */
export class GradingAccuracy {
  readonly evals: EvalResults;

  constructor(private readonly o: { db: Db; clock: Pick<Clock, "now">; gradings: GradingStore; scores: ScoreStore; rotation: GvRotation }) {
    this.evals = new EvalResults(o.db);
  }

  /** Per level, over the `AGREEMENT_DAYS` before now. */
  levels(now: Date = this.o.clock.now()): LevelAccuracy[] {
    const since = new Date(now.getTime() - AGREEMENT_DAYS * DAY_MS);
    const rows = this.o.db
      .prepare(
        `SELECT id FROM p_linglot_gradings WHERE (state IN ('approved', 'returned') AND approved_at >= ? AND approved_at <= ?)
           OR (state = 'held' AND created_at >= ? AND created_at <= ?) ORDER BY created_at, rowid`,
      )
      .all(since.toISOString(), now.toISOString(), since.toISOString(), now.toISOString()) as { id: string }[];
    const list: AgreementGrading[] = [];
    for (const { id } of rows) {
      const g = this.o.gradings.get(id);
      if (g === undefined) continue;
      const a = this.asAgreement(g);
      if (a !== undefined) list.push(a);
    }
    const firsts = this.o.db.prepare("SELECT level, MIN(approved_at) AS first FROM p_linglot_gradings WHERE approved_at IS NOT NULL GROUP BY level").all() as { level: string | null; first: string }[];
    const firstOf = new Map(firsts.map((f) => [f.level ?? "?", new Date(f.first)]));
    return agreementOf(list, this.o.gradings.disagreements({ since: new Date(since.getTime() - AGREEMENT_DAYS * DAY_MS) })).map((a) => {
      const windowFull = (firstOf.get(a.level)?.getTime() ?? Infinity) <= since.getTime();
      return { ...a, windowFull, reviewGateReached: windowFull && a.meetsReviewGate };
    });
  }

  /** A grading as the agreement counts it; undefined for work held by hand that is not the rotation student's. */
  private asAgreement(g: Grading): AgreementGrading | undefined {
    const base = { id: g.id, ...(g.level !== undefined ? { level: g.level } : {}), ...(g.botScore !== undefined ? { botScore: g.botScore } : {}) };
    if (g.state !== "held") return { ...base, itemsGraded: botGradedItems(g), ...(g.score !== undefined ? { finalScore: g.score } : {}) };
    if (this.o.rotation.studentOf(g.classId, g.isoWeek) !== g.studentId) return undefined;
    const own = this.o.scores
      .forWeek(g.classId, g.isoWeek)
      .find((s) => s.studentId === g.studentId && s.kind === "workbook" && s.source !== "bot" && s.source !== "screenshot" && s.value !== undefined);
    return { ...base, itemsGraded: 0, rotation: true, ...(own?.value !== undefined ? { finalScore: own.value } : {}) };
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

/** The eval set's state of a level in a few words: passed, not passed (with its numbers), or not run. */
export function evalText(r: EvalResult | undefined, g: EvalGate): { vi: string; en: string } {
  const need = { vi: `cần khớp ít nhất ${pct(g.evalItems, "vi")} số câu trên ít nhất ${g.evalPages} trang`, en: `it needs at least ${pct(g.evalItems, "en")} of items on at least ${g.evalPages} pages` };
  if (r === undefined) return { vi: `chưa chạy bộ chấm thử (${need.vi})`, en: `the eval set has not been run (${need.en})` };
  const got = r.items === 0 ? { vi: "không câu nào chấm được", en: "no item graded" } : { vi: `khớp ${pct(r.itemsAgreed / r.items, "vi")} số câu`, en: `${pct(r.itemsAgreed / r.items, "en")} of items agreed` };
  const body = { vi: `${r.pages} trang, ${got.vi}, ngày ${ddmm(r.runAt)}`, en: `${r.pages} pages, ${got.en}, on ${ddmm(r.runAt)}` };
  return evalPasses(r, g) ? { vi: `bộ chấm thử đạt (${body.vi})`, en: `eval set passed (${body.en})` } : { vi: `bộ chấm thử chưa đạt (${body.vi}; ${need.vi})`, en: `eval set not passed (${body.en}; ${need.en})` };
}

/**
 * One level's line: the GV's agreement over four weeks (items left as graded, scores within ±0.25), the eval set's state
 * (drafting until it passes) and whether the §5.1 gate is reached. Numbers only, never a name.
 */
export function accuracyLine(level: string, a: LevelAccuracy | undefined, r: EvalResult | undefined, g: EvalGate): { vi: string; en: string } {
  const vi: string[] = [];
  const en: string[] = [];
  if (a === undefined || a.gradings === 0) {
    vi.push("4 tuần qua chưa có bài nào được duyệt");
    en.push("no approved work in the last four weeks");
  } else {
    vi.push(
      a.itemAgreement === undefined ? "4 tuần qua chưa có câu nào được chấm" : `4 tuần qua giáo viên giữ nguyên ${pct(a.itemAgreement, "vi")} số câu đã chấm (${a.items} câu)`,
      a.scoreAgreement === undefined ? "chưa so được điểm" : `${pct(a.scoreAgreement, "vi")} số bài điểm lệch không quá 0,25 (${a.scored} bài)`,
    );
    en.push(
      a.itemAgreement === undefined ? "no item graded in the last four weeks" : `the GV kept ${pct(a.itemAgreement, "en")} of the item verdicts in the last four weeks (${a.items} items)`,
      a.scoreAgreement === undefined ? "no score to compare" : `${pct(a.scoreAgreement, "en")} of scores within 0.25 (${a.scored} pieces of work)`,
    );
  }
  const ev = evalText(r, g);
  vi.push(evalPasses(r, g) ? ev.vi : `đang chấm thử, chưa gửi giáo viên và gia đình: ${ev.vi}`);
  en.push(evalPasses(r, g) ? ev.en : `drafting, nothing goes to the GV or families: ${ev.en}`);
  if (a?.reviewGateReached === true) {
    vi.push("đã đạt ngưỡng §5.1 (≥ 97 % số câu, ≥ 95 % số điểm, đủ 4 tuần); giáo viên vẫn duyệt mọi lượt bài cho đến khi ban quản lý quyết khác");
    en.push("the §5.1 gate is reached (≥ 97 % of items, ≥ 95 % of scores, four full weeks); the GV still approves every batch until the management decides otherwise");
  }
  return { vi: `${level}: ${vi.join("; ")}.`, en: `${level}: ${en.join("; ")}.` };
}
