import { isoWeekVn, vnDate, vnParts, type Bi, type FeatureCtx, type FeatureDb, type Mode, type TemplatesPort } from "@linglot/core";
import { addDays } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import type { AssignmentKind } from "../../src/domain/events.js";
import { StepLedger } from "../../src/domain/steps.js";
import { nextIsoWeek } from "../../src/domain/submissions.js";
import { parseHm } from "../../src/domain/text.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import type { LinglotServices } from "../../src/services.js";
import type { FridayProgressSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "friday-progress";
export const TABLE_ACTION = "progress.fridayTable";

const MIN = 60_000;
const HOUR = 3_600_000;
/** A table missed in the last day and a half is still recorded as skipped (the morning message names it); older ones are not looked at. */
const SKIP_LOOKBACK_MS = 36 * HOUR;

export const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
export const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** One ledger per database handle, so the steps this run of the bot claimed are known to it until they finish. */
const ledgers = new WeakMap<FeatureDb, StepLedger>();
export function ledgerOf(ctx: Ctx): StepLedger {
  let l = ledgers.get(ctx.db);
  if (!l) {
    l = new StepLedger(ctx.db, "f_friday_progress_steps", { clock: ctx.clock, log: ctx.log });
    ledgers.set(ctx.db, l);
  }
  return l;
}

/** The ledger key of a class's table: `friday-table:<classId>:<isoWeek>` (also the post's idempotency key, after the feature id). */
export const tableKey = (classId: string, isoWeek: string): string => `friday-table:${classId}:${isoWeek}`;

// --- time ----------------------------------------------------------------------------------------------------------------

const pad = (n: number): string => String(n).padStart(2, "0");

/** The Vietnam instant of `hhmm` on `date` (yyyy-mm-dd). */
export function atTime(date: string, hm: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hm);
  return vnDate(y, m, d, h, min);
}

/** The day (yyyy-mm-dd) the table of the ISO week `week` is posted. */
export const tableDay = (set: FridayProgressSettings, week: string): string => addDays(mondayOfIsoWeek(week), set.postAt.weekday - 1);

/** The table's window in the ISO week `week`: its day at `postAt.at`, until `until` (never before a minute after it opens). */
export function tableWindow(set: FridayProgressSettings, week: string): { dueAt: Date; until: Date } {
  const day = tableDay(set, week);
  const dueAt = atTime(day, set.postAt.at);
  const until = atTime(day, set.until);
  return { dueAt, until: until.getTime() > dueAt.getTime() ? until : new Date(dueAt.getTime() + MIN) };
}

/** The end of the week's Saturday (Sunday 00:00): only assignments due before it are in the table. */
const endOfSaturday = (week: string): Date => atTime(addDays(mondayOfIsoWeek(week), 6), "00:00");

export const ddmmOfDate = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
export const hhmm = (d: Date): string => `${pad(vnParts(d).hh)}:${pad(vnParts(d).mm)}`;

// --- the table -----------------------------------------------------------------------------------------------------------

/** One cell: received, still missing, not counted (paused or extended past Saturday), or photos received but not yet placed. */
export type Mark = "done" | "missing" | "excused" | "unsure";
export const SYMBOL: Record<Mark, string> = { done: "✅", missing: "❌", excused: "–", unsure: "?" };

export type Column = { assignmentId: string; vi: string; en: string };
export type Row = { studentId: string; name: string; marks: Mark[] };
export type Table = { columns: Column[]; rows: Row[] };

/** How each kind of homework is named in the table. */
const KIND_NAMES: Record<AssignmentKind, Bi> = {
  workbook: { vi: "Workbook", en: "Workbook" },
  k12: { vi: "K12", en: "K12" },
  shadowing: { vi: "Shadowing", en: "Shadowing" },
  summary: { vi: "Tóm tắt", en: "Summary" },
  notebook: { vi: "Vở ghi", en: "Notebook" },
  workbook_fix: { vi: "vở chữa Workbook", en: "Workbook corrections" },
  writing_fix: { vi: "vở chữa bài viết", en: "writing corrections" },
  supplementary: { vi: "Bài bổ trợ", en: "Supplementary" },
  test: { vi: "Bài kiểm tra", en: "Test" },
};

/**
 * The columns of the week's table: the assignments of the posted plan due by this Saturday, of the kinds Vinh can see
 * (setting `kinds`), first due first. A kind with two assignments is named by their titles. Empty when the plan of the
 * week is not posted: families were never told of it, so nothing is marked against it.
 */
export function columnsOf(ctx: Ctx, classId: string, week: string): Column[] {
  const set = ctx.settings.get<FridayProgressSettings>(classId);
  const status = ctx.pack.weeks.get(classId, week)?.status;
  if (status !== "posted") return [];
  const end = endOfSaturday(week).getTime();
  const list = ctx.pack.weeks
    .assignments(classId, week)
    .filter((a) => set.kinds[a.kind] && a.dueAt.getTime() < end)
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
  return list.map((a) => {
    const two = list.filter((x) => x.kind === a.kind).length > 1;
    const k = KIND_NAMES[a.kind];
    return { assignmentId: a.id, vi: two ? a.title : k.vi, en: two ? a.title : k.en };
  });
}

/**
 * The marks of each active student for the given columns, at `now`. Received means a submission placed on the assignment
 * or a score for it. A paused student, or one whose extension runs past this Saturday, gets "–" instead of ❌; a student who
 * sent photos for the week that are not placed on an assignment yet gets "?" instead of ❌ (Vinh cannot say what is
 * missing). `only`: those students only (an approved table keeps its rows). Students with everything received come first.
 */
export function rowsOf(ctx: Ctx, classId: string, week: string, columns: Column[], only?: string[]): Row[] {
  const subs = [week, nextIsoWeek(week)].flatMap((w) => ctx.pack.submissions.forWeek(classId, w)).filter((s) => s.forWeek === week);
  const scores = ctx.pack.scores.forWeek(classId, week);
  const assignments = new Map(ctx.pack.weeks.assignments(classId, week).map((a) => [a.id, a]));
  const end = endOfSaturday(week).getTime();
  const rows: Row[] = [];
  for (const st of ctx.pack.students.list(classId)) {
    if (only !== undefined && !only.includes(st.id)) continue;
    const mine = subs.filter((s) => s.studentId === st.id);
    const paused = ctx.pack.families.pausedUntil(st.id) !== undefined;
    const unplaced = mine.some((s) => s.assignmentId === undefined);
    const marks = columns.map((c): Mark => {
      const a = assignments.get(c.assignmentId);
      if (mine.some((s) => s.assignmentId === c.assignmentId)) return "done";
      if (a && scores.some((s) => s.studentId === st.id && (s.assignmentId === a.id || (s.assignmentId === undefined && s.kind === a.kind)))) return "done";
      const ext = ctx.pack.submissions.extensionOf(st.id, c.assignmentId);
      if (paused || (ext !== undefined && ext.dueAt.getTime() >= end)) return "excused";
      return unplaced ? "unsure" : "missing";
    });
    rows.push({ studentId: st.id, name: st.name, marks });
  }
  const complete = (r: Row): boolean => r.marks.every((m) => m === "done");
  return [...rows.filter(complete), ...rows.filter((r) => !complete(r))];
}

/** The week's table, or undefined when there is nothing to show (no posted plan, no column, no student). */
export function tableOf(ctx: Ctx, classId: string, week: string): Table | undefined {
  const columns = columnsOf(ctx, classId, week);
  if (columns.length === 0) return undefined;
  const rows = rowsOf(ctx, classId, week, columns);
  return rows.length === 0 ? undefined : { columns, rows };
}

/** The table as the class group reads it, in both languages: one line per student, each assignment with its mark. */
export function renderTable(templates: Pick<TemplatesPort, "both">, classId: string, week: string, t: Table): Bi {
  const line = (r: Row, i: number, lang: "vi" | "en"): string => `${i + 1}. ${r.name}: ${t.columns.map((c, j) => `${c[lang]} ${SYMBOL[r.marks[j] ?? "missing"]}`).join(" · ")}`;
  const monday = mondayOfIsoWeek(week);
  const marks = new Set(t.rows.flatMap((r) => r.marks));
  return templates.both("table", {
    classId,
    from: ddmmOfDate(monday),
    to: ddmmOfDate(addDays(monday, 6)),
    table: { vi: t.rows.map((r, i) => line(r, i, "vi")).join("\n"), en: t.rows.map((r, i) => line(r, i, "en")).join("\n") },
    excused: marks.has("excused"),
    unsure: marks.has("unsure"),
  });
}

// --- the tick -------------------------------------------------------------------------------------------------------------

type Outcome = Awaited<ReturnType<Ctx["pack"]["run"]>>;

/** One alert per class per day: nothing is posted to a class that has no single main group, and BQL is told why (not in shadow). */
function alertNoMain(ctx: Ctx, classId: string, week: string, why: Bi, mode: Mode, now: Date): void {
  if (mode === "shadow") return;
  const day = `${vnParts(now).y}-${pad(vnParts(now).m)}-${pad(vnParts(now).d)}`;
  const monday = ddmmOfDate(mondayOfIsoWeek(week));
  ctx.pack.alert({
    level: "warn",
    key: `friday-progress-no-main:${classId}:${day}`,
    titleVi: `Lớp ${classId} không có đúng một nhóm chính nên Linglot không đăng được bảng tiến độ thứ 6`,
    detailVi: `Linglot không đăng bảng tiến độ nộp bài tuần ${monday} vào nhóm của lớp ${classId}. ${why.vi}`,
    titleEn: `Class ${classId} has no single main group, so Linglot cannot post the Friday progress table`,
    detailEn: `Linglot did not post the homework progress table for the week of ${monday} to class ${classId}'s groups. ${why.en}`,
  });
}

async function tableStep(ctx: Ctx, cls: ClassRecord, set: FridayProgressSettings, now: Date, mode: Mode): Promise<void> {
  const ledger = ledgerOf(ctx);
  for (const week of new Set([isoWeekVn(now), isoWeekVn(new Date(now.getTime() - 7 * 24 * HOUR))])) {
    const { dueAt, until } = tableWindow(set, week);
    if (now.getTime() < dueAt.getTime() || now.getTime() >= until.getTime() + SKIP_LOOKBACK_MS) continue;
    // No posted plan with work due by Saturday, or no student: there is no table to post that week.
    const table = tableOf(ctx, cls.id, week);
    if (!table) continue;
    const key = tableKey(cls.id, week);
    if (ledger.claim(key, { dueAt, until, now }) !== "run") continue;
    try {
      const main = ctx.pack.classes.mainGroupOf(cls.id);
      if (!main.ok) {
        ledger.finish(key, "failed", main.reason.en);
        alertNoMain(ctx, cls.id, week, main.reason, mode, now);
        continue;
      }
      const gvId = ctx.pack.people.gvOf(cls.id);
      const args = { classId: cls.id, isoWeek: week, ...(gvId !== undefined ? { gvId } : {}), columns: table.columns, rows: table.rows.map((r) => ({ studentId: r.studentId, name: r.name, marks: r.marks })) };
      const out: Outcome = await ctx.pack.run({ action: TABLE_ACTION, args, requester: { kind: "scheduler" }, reason: `Friday progress table ${cls.id} ${week}` });
      if (out.status === "awaiting_confirmation" || out.status === "done" || out.status === "duplicate") ledger.finish(key, "done", out.status);
      else {
        ledger.finish(key, "failed", out.messageEn ?? out.status);
        ctx.log.warn({ key, status: out.status, message: out.messageEn }, "Friday progress table was not started");
      }
    } catch (err) {
      ledger.finish(key, "failed", msgOf(err));
      throw err;
    }
  }
}

/**
 * Once a minute: each class's Friday progress table (19:00 by default). It is claimed in the ledger first, so it runs once
 * whatever the restarts, and one whose window closed is skipped, never posted late.
 */
export async function tick(ctx: Ctx): Promise<void> {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  const now = ctx.clock.now();
  for (const cls of ctx.pack.classes.list({ status: "active" })) {
    try {
      await tableStep(ctx, cls, ctx.settings.get<FridayProgressSettings>(cls.id), now, mode);
    } catch (err) {
      ctx.log.error({ classId: cls.id, err: msgOf(err) }, "Friday progress table failed");
    }
  }
}

/** A person already posted the week's table (the observer noted it, perhaps while the GV's approval waited). */
export const doneByPerson = (ctx: Ctx, key: string): boolean => ctx.db.prepare('SELECT 1 FROM f_friday_progress_by_person WHERE "key" = ?').get(key) !== undefined;

/** Records that a person posted the table: the ledger never runs it, and a table already waiting for approval posts nothing. */
export function markByPerson(ctx: Ctx, key: string, by: string, at: Date): void {
  ledgerOf(ctx).markByPerson(key, by, at);
  ctx.db.prepare('INSERT INTO f_friday_progress_by_person ("key", "by", at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').run(key, by, at.toISOString());
}
