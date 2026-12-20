import { biText, vnDate, vnParts, type Bi, type FeatureCtx, type FeatureDb, type Mode } from "@linglot/core";
import { StepLedger } from "../../src/domain/steps.js";
import { parseHm } from "../../src/domain/text.js";
import type { LinglotServices } from "../../src/services.js";
import type { MonthlyReportSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "monthly-report";

const MIN = 60_000;
/** A step missed in the last day and a half is still recorded as skipped (the morning message names it). */
const SKIP_LOOKBACK_MS = 36 * 3_600_000;

export const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
export const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** One ledger per database handle, so the steps this run of the bot claimed are known to it until they finish. */
const ledgers = new WeakMap<FeatureDb, StepLedger>();
export function ledgerOf(ctx: Ctx): StepLedger {
  let l = ledgers.get(ctx.db);
  if (!l) {
    l = new StepLedger(ctx.db, "f_monthly_report_steps", { clock: ctx.clock, log: ctx.log });
    ledgers.set(ctx.db, l);
  }
  return l;
}

const pad = (n: number): string => String(n).padStart(2, "0");
/** `yyyy-mm`: the month a report is about, also its ledger key and the key of its AI snapshot. */
export const monthKey = (y: number, m: number): string => `${y}-${pad(m)}`;
/** Ledger key (also the send's idempotency key, after the feature id). */
export const reportKey = (month: string): string => `monthly:${month}`;

const prevOf = (y: number, m: number): { y: number; m: number } => (m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 });
const nextOf = (y: number, m: number): { y: number; m: number } => (m === 12 ? { y: y + 1, m: 1 } : { y, m: m + 1 });
const monthStart = (y: number, m: number): Date => vnDate(y, m, 1, 0, 0);
const lastDayOf = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** The Vietnam instant of `hm` on `date` (yyyy-mm-dd). */
function atTime(date: string, hm: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hm);
  return vnDate(y, m, d, h, min);
}

// --- the period -----------------------------------------------------------------------------------------------------------------

/** A calendar month in Vietnam time, or its start up to now (`partial`) while the month is not over. */
export type Period = { year: number; month: number; from: Date; to: Date; partial: boolean };

/**
 * The month asked for. Nothing asked: last month (what the report on the 1st is about). A month number alone is the latest
 * such month that is not in the future; the current month is shown up to now (`partial`). A month after this one is refused.
 */
export function periodOf(now: Date, o: { month?: number; year?: number; which?: "this" | "last" }): { ok: true; period: Period } | { ok: false; reason: Bi } {
  const p = vnParts(now);
  let y = p.y;
  let m = p.m;
  if (o.month !== undefined) {
    m = o.month;
    y = o.year ?? (m <= p.m ? p.y : p.y - 1);
  } else if (o.which !== "this") {
    ({ y, m } = prevOf(p.y, p.m));
  }
  if (y * 12 + m > p.y * 12 + p.m) {
    return { ok: false, reason: { vi: `Tháng ${m}/${y} chưa tới nên chưa có báo cáo. {{You}} chọn tháng này hoặc một tháng đã qua giúp {{me}} nhé.`, en: `${m}/${y} has not come yet, so there is no report. Please pick this month or an earlier one.` } };
  }
  const partial = y === p.y && m === p.m;
  const n = nextOf(y, m);
  return { ok: true, period: { year: y, month: m, from: monthStart(y, m), to: partial ? now : monthStart(n.y, n.m), partial } };
}

// --- the facts ------------------------------------------------------------------------------------------------------------------

/** What one person did in the period. Counts only; a late fact is counted by its state, never with an amount (§1.7). */
export type PersonRow = {
  name: string;
  classes: string;
  held: number;
  cancelled: number;
  linkC: number;
  linkP: number;
  reportC: number;
  reportP: number;
  planC: number;
  planP: number;
  statsC: number;
  statsP: number;
  otherC: number;
  otherP: number;
  batches: number;
  /** Mean hours from a batch opening to its approval, one decimal; "-" when there was none. */
  avgHours: string;
  turns: number;
  turnsDone: number;
  cycles: number;
  raised: number;
  closed: number;
  waiting: number;
};

export type Report = {
  period: Period;
  people: PersonRow[];
  /** Percent of the month's AI limit used (never an amount of money); undefined when it is not known. */
  aiPercent?: number;
};

type Acc = PersonRow & { hours: number };

const blank = (name: string, classes: string): Acc => ({
  name, classes, held: 0, cancelled: 0, linkC: 0, linkP: 0, reportC: 0, reportP: 0, planC: 0, planP: 0, statsC: 0, statsP: 0, otherC: 0, otherP: 0,
  batches: 0, avgHours: "-", turns: 0, turnsDone: 0, cycles: 0, raised: 0, closed: 0, waiting: 0, hours: 0,
});

const inRange = (d: Date | undefined, p: Period): boolean => d !== undefined && d.getTime() >= p.from.getTime() && d.getTime() < p.to.getTime();

/** This month's AI use as a percent of the limit, read live; undefined when there is no limit. */
function livePercent(ctx: Ctx): number | undefined {
  const s = ctx.ai.spend();
  return s.capUsd > 0 ? Math.round((1000 * s.monthUsd) / s.capUsd) / 10 : undefined;
}

/** The percent of a past month, as last seen in that month. */
function snapshotPercent(ctx: Ctx, month: string): number | undefined {
  const r = ctx.db.prepare("SELECT percent FROM f_monthly_report_ai WHERE month = ?").get(month) as { percent: number } | undefined;
  return r?.percent;
}

/** Keeps the month's last-seen percentage (written when it changes), so the next month's report can state it. */
export function recordAi(ctx: Ctx, now: Date): void {
  try {
    const percent = livePercent(ctx);
    if (percent === undefined) return;
    const p = vnParts(now);
    ctx.db
      .prepare("INSERT INTO f_monthly_report_ai (month, percent, at) VALUES (?, ?, ?) ON CONFLICT (month) DO UPDATE SET percent = excluded.percent, at = excluded.at WHERE percent <> excluded.percent")
      .run(monthKey(p.y, p.m), percent, now.toISOString());
  } catch (err) {
    ctx.log.warn({ err: msgOf(err) }, "the AI percentage was not kept");
  }
}

/**
 * The report's numbers for a period, per person (the GV of each class, and anyone a lapse names). Shadow flags and lapses are
 * never counted; a lapse BQL dismissed is not counted; confirmed and pending ones are counted apart.
 */
export function buildReport(ctx: Ctx, period: Period, names: Map<string, string>): Report {
  const classes = ctx.pack.classes.list();
  const classToGv = new Map<string, string>();
  const classesOf = new Map<string, string[]>();
  for (const c of classes) {
    if (c.gvId === undefined) continue;
    classToGv.set(c.id, c.gvId);
    classesOf.set(c.gvId, [...(classesOf.get(c.gvId) ?? []), c.id]);
  }
  const rows = new Map<string, Acc>();
  const rowOf = (id: string): Acc => {
    let r = rows.get(id);
    if (!r) {
      r = blank(names.get(id) ?? "", (classesOf.get(id) ?? []).join(", "));
      rows.set(id, r);
    }
    return r;
  };
  for (const id of classesOf.keys()) rowOf(id);

  for (const [classId, gv] of classToGv) {
    const r = rowOf(gv);
    r.held += ctx.pack.calendar.list(classId, period.from, period.to, { status: ["held"] }).length;
    r.cancelled += ctx.pack.calendar.list(classId, period.from, period.to, { status: ["cancelled"] }).length;
  }

  for (const e of ctx.pack.lapseDecisions.list({ since: period.from, until: period.to })) {
    if (e.state === "dismissed") continue;
    const r = rowOf(e.personId);
    const field = ({ "zoom-link-late": "link", "report-late": "report", "plan-late": "plan", "stats-late": "stats" } as Partial<Record<string, "link" | "report" | "plan" | "stats">>)[e.kind] ?? "other";
    r[e.state === "confirmed" ? (`${field}C` as const) : (`${field}P` as const)]++;
  }

  const batches = ctx.db.prepare("SELECT class_id, created_at, approved_at FROM p_linglot_grading_batches WHERE state = 'approved' AND approved_at >= ? AND approved_at < ?").all(period.from.toISOString(), period.to.toISOString()) as {
    class_id: string;
    created_at: string;
    approved_at: string;
  }[];
  for (const b of batches) {
    const gv = classToGv.get(b.class_id);
    if (gv === undefined) continue;
    const r = rowOf(gv);
    r.batches++;
    r.hours += Math.max(0, new Date(b.approved_at).getTime() - new Date(b.created_at).getTime()) / 3_600_000;
  }

  const turns = ctx.db.prepare("SELECT class_id, done_at FROM p_linglot_rotation WHERE set_at >= ? AND set_at < ?").all(period.from.toISOString(), period.to.toISOString()) as { class_id: string; done_at: string | null }[];
  for (const t of turns) {
    const gv = classToGv.get(t.class_id);
    if (gv === undefined) continue;
    const r = rowOf(gv);
    r.turns++;
    if (t.done_at !== null) r.turnsDone++;
  }

  for (const c of ctx.pack.tests.closedBetween(period.from, period.to)) {
    const gv = classToGv.get(c.classId);
    if (gv !== undefined) rowOf(gv).cycles++;
  }

  for (const f of ctx.pack.flags.between(period.from, period.to)) {
    const gv = classToGv.get(f.classId);
    if (gv === undefined) continue;
    const r = rowOf(gv);
    if (inRange(f.raisedAt, period)) r.raised++;
    if (inRange(f.closedAt, period)) r.closed++;
  }

  for (const w of ctx.pack.unansweredBetween(period.from, period.to)) {
    const gv = w.gvId ?? classToGv.get(w.classId);
    if (gv !== undefined) rowOf(gv).waiting += w.count;
  }

  const people = [...rows.values()].map(({ hours, ...r }) => ({ ...r, avgHours: r.batches > 0 ? String(Math.round((10 * hours) / r.batches) / 10) : "-" }));
  const ai = period.partial ? livePercent(ctx) : snapshotPercent(ctx, monthKey(period.year, period.month));
  return { period, people, ...(ai !== undefined ? { aiPercent: ai } : {}) };
}

const ddmm = (d: string): string => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const dayOf = (d: Date): string => {
  const p = vnParts(d);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
};

/** The report as text: written from the numbers by a template, never by a model. */
export function renderReport(ctx: Ctx, r: Report): Bi {
  const { period } = r;
  const sum = (f: (p: PersonRow) => number): number => r.people.reduce((n, p) => n + f(p), 0);
  return ctx.templates.both("report", {
    month: `${pad(period.month)}/${period.year}`,
    from: ddmm(`${period.year}-${pad(period.month)}-01`),
    to: ddmm(period.partial ? dayOf(period.to) : `${period.year}-${pad(period.month)}-${pad(lastDayOf(period.year, period.month))}`),
    partial: period.partial,
    gvs: r.people,
    totalHeld: sum((p) => p.held),
    totalCancelled: sum((p) => p.cancelled),
    totalLateC: sum((p) => p.linkC + p.reportC + p.planC + p.statsC + p.otherC),
    totalLateP: sum((p) => p.linkP + p.reportP + p.planP + p.statsP + p.otherP),
    totalBatches: sum((p) => p.batches),
    totalTurns: sum((p) => p.turns),
    totalTurnsDone: sum((p) => p.turnsDone),
    totalCycles: sum((p) => p.cycles),
    totalRaised: sum((p) => p.raised),
    totalClosed: sum((p) => p.closed),
    totalWaiting: sum((p) => p.waiting),
    aiKnown: r.aiPercent !== undefined,
    aiUnknown: r.aiPercent === undefined,
    aiPercent: r.aiPercent ?? 0,
  });
}

/** Display names of the staff and control groups' members by Zalo id; empty for those that cannot be read (logged). */
export async function staffNames(ctx: Ctx): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const groups = new Set(ctx.directory.activeGroups().filter((g) => g.kind === "staff" || g.kind === "control").map((g) => g.zaloId));
  const control = ctx.pack.pinned().controlGroupId;
  if (control !== undefined) groups.add(control);
  for (const groupId of groups) {
    try {
      for (const m of await ctx.pack.channel.groupMembers(groupId)) if (!m.isSelf && m.displayName.trim() !== "" && !names.has(m.id)) names.set(m.id, m.displayName.trim());
    } catch (err) {
      ctx.log.warn({ err: msgOf(err), groupId }, "members not readable");
    }
  }
  return names;
}

// --- the step -------------------------------------------------------------------------------------------------------------------

/**
 * Once a minute: keeps the AI percentage, and on the set day (the 1st) from `at` until `until` sends last month's report to the
 * control group, once. A report whose window passed while the bot was down is recorded as skipped (the morning message names
 * it) and never sent late.
 */
export async function tick(ctx: Ctx): Promise<void> {
  if (modeOf(ctx) === "off") return;
  const now = ctx.clock.now();
  recordAi(ctx, now);
  const set = ctx.settings.get<MonthlyReportSettings>();
  const p = vnParts(now);
  const day = `${p.y}-${pad(p.m)}-${pad(set.day)}`;
  const dueAt = atTime(day, set.at);
  const end = atTime(day, set.until);
  const until = end.getTime() > dueAt.getTime() ? end : new Date(dueAt.getTime() + MIN);
  if (now.getTime() < dueAt.getTime() || now.getTime() >= until.getTime() + SKIP_LOOKBACK_MS) return;
  const prev = prevOf(p.y, p.m);
  const key = reportKey(monthKey(prev.y, prev.m));
  const ledger = ledgerOf(ctx);
  if (ledger.claim(key, { dueAt, until, now }) !== "run") return;
  try {
    const control = ctx.pack.pinned().controlGroupId;
    if (control === undefined) {
      ledger.finish(key, "failed", "no control group is pinned");
      return;
    }
    const asked = periodOf(now, {});
    if (!asked.ok) {
      ledger.finish(key, "failed", "no period");
      return;
    }
    const b = renderReport(ctx, buildReport(ctx, asked.period, await staffNames(ctx)));
    ctx.send({ threadId: control, threadKind: "group", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:${key}`, priority: 3, deadline: until });
    ledger.finish(key, "done");
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}
