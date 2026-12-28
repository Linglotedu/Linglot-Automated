import { isoWeekVn, vnDate, vnParts, type Bi, type FeatureCtx, type FeatureDb, type Mode } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { addDays, vnDay } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { StepLedger } from "../../src/domain/steps.js";
import { parseHm } from "../../src/domain/text.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import type { LinglotServices } from "../../src/services.js";
import { spanOf } from "../../src/stats.js";
import type { FridayProgressSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "friday-progress";
export const TABLE_ACTION = "progress.fridayTable";

const MIN = 60_000;
const HOUR = 3_600_000;
/** A table missed in the last day and a half is still recorded as skipped; older ones are not looked at. */
const SKIP_LOOKBACK_MS = 36 * HOUR;

export const modeOf = (ctx: Ctx, classId?: string): Mode => ctx.pack.modeOf(FEATURE_ID, classId);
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

// --- the tick -------------------------------------------------------------------------------------------------------------

type Outcome = Awaited<ReturnType<Ctx["pack"]["run"]>>;

/** The table of a class is done for the week: each child's list of missing work may go out. A draft told the class nothing. */
export function tableDone(ctx: Ctx, classId: string, isoWeek: string): void {
  if (modeOf(ctx) !== "shadow") ctx.pack.emit("stats.friday", { classId, isoWeek, at: ctx.clock.now() });
}

/** One alert per class per day: nothing is posted to a class that has no single main group, and BQL is told why (not in shadow). */
function alertNoMain(ctx: Ctx, classId: string, week: string, why: Bi, mode: Mode, now: Date): void {
  if (mode === "shadow") return;
  const day = `${vnParts(now).y}-${pad(vnParts(now).m)}-${pad(vnParts(now).d)}`;
  const { from } = spanOf(week);
  ctx.pack.alert({
    level: "warn",
    key: `friday-progress-no-main:${classId}:${day}`,
    titleVi: `Lớp ${classId} không có đúng một nhóm chính nên Linglot không đăng được bảng thống kê tạm thời`,
    detailVi: `Linglot không đăng bảng thống kê tạm thời tuần ${from} vào nhóm của lớp ${classId}. ${why.vi}`,
    titleEn: `Class ${classId} has no single main group, so Linglot cannot post the provisional table`,
    detailEn: `Linglot did not post the provisional table for the week of ${from} to class ${classId}'s groups. ${why.en}`,
  });
}

async function tableStep(ctx: Ctx, cls: ClassRecord, set: FridayProgressSettings, now: Date, mode: Mode): Promise<void> {
  const ledger = ledgerOf(ctx);
  for (const week of new Set([isoWeekVn(now), isoWeekVn(new Date(now.getTime() - 7 * 24 * HOUR))])) {
    const { dueAt, until } = tableWindow(set, week);
    if (now.getTime() < dueAt.getTime() || now.getTime() >= until.getTime() + SKIP_LOOKBACK_MS) continue;
    // A day off, or a week without homework, has no table to miss.
    if (ctx.pack.classes.offOn(cls.id, vnDay(dueAt))) continue;
    if (ctx.pack.weeks.assignments(cls.id, week).length === 0 && ctx.pack.scores.forWeek(cls.id, week).length === 0) continue;
    const key = tableKey(cls.id, week);
    if (ledger.claim(key, { dueAt, until, now }) !== "run") continue;
    try {
      const main = ctx.pack.classes.mainGroupOf(cls.id);
      if (!main.ok) {
        ledger.finish(key, "failed", main.reason.en);
        alertNoMain(ctx, cls.id, week, main.reason, mode, now);
        tableDone(ctx, cls.id, week);
        continue;
      }
      const out: Outcome = await ctx.pack.run({ action: TABLE_ACTION, args: { classId: cls.id, isoWeek: week }, requester: { kind: "scheduler" }, reason: `Friday table ${cls.id} ${week}` });
      if (out.status === "awaiting_confirmation" || out.status === "done" || out.status === "duplicate") ledger.finish(key, "done", out.status);
      else {
        ledger.finish(key, "failed", out.messageEn ?? out.status);
        ctx.log.warn({ key, status: out.status, message: out.messageEn }, "the Friday table was not started");
      }
    } catch (err) {
      ledger.finish(key, "failed", msgOf(err));
      throw err;
    }
  }
}

/**
 * Once a minute: each class's provisional table (20:30), one class after the other, so each is posted as soon as it is made. It
 * is claimed in the ledger first, so it runs once whatever the restarts, and one whose window closed is skipped, never late.
 */
export async function tick(ctx: Ctx): Promise<void> {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  const now = ctx.clock.now();
  // One learner needs no table on Friday: what is missing is in the reminders.
  for (const cls of ctx.pack.classes.list({ status: "active" }).filter((c) => c.kind === "group")) {
    try {
      await tableStep(ctx, cls, ctx.settings.get<FridayProgressSettings>(cls.id), now, mode);
    } catch (err) {
      ctx.log.error({ classId: cls.id, err: msgOf(err) }, "the Friday table failed");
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
