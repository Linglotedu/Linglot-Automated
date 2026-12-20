import { isoWeekVn, vnDate, vnParts, type Bi, type FeatureCtx, type FeatureDb, type Mode } from "@linglot/core";
import { addDays, type SessionRecord } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { StepLedger } from "../../src/domain/steps.js";
import { parseHm } from "../../src/domain/text.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import type { LinglotServices } from "../../src/services.js";
import type { RemindersSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "reminders";
export const DEADLINE_ACTION = "reminder.deadline";
export const TOMORROW_ACTION = "reminder.sessionTomorrow";
export const SOON_ACTION = "reminder.sessionSoon";

const MIN = 60_000;
const HOUR = 3_600_000;
/** A deadline reminder missed in the last day and a half is still recorded as skipped (the digest names it); older ones are not looked at. */
const SKIP_LOOKBACK_MS = 36 * HOUR;

export const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
export const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** One ledger per database handle, so the steps this run of the bot claimed are known to it until they finish. */
const ledgers = new WeakMap<FeatureDb, StepLedger>();
export function ledgerOf(ctx: Ctx): StepLedger {
  let l = ledgers.get(ctx.db);
  if (!l) {
    l = new StepLedger(ctx.db, "f_reminders_steps", { clock: ctx.clock, log: ctx.log });
    ledgers.set(ctx.db, l);
  }
  return l;
}

export const deadlineKey = (classId: string, week: string): string => `deadline:${classId}:${week}`;
export const tomorrowKey = (sessionId: string): string => `tomorrow:${sessionId}`;
export const soonKey = (sessionId: string): string => `soon:${sessionId}`;

// --- time ----------------------------------------------------------------------------------------------------------------

/** The Vietnam instant of `hhmm` on `date` (yyyy-mm-dd). */
export function atTime(date: string, hhmm: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hhmm);
  return vnDate(y, m, d, h, min);
}

/** The window of a step: it closes at `until`, and never before a minute after it opens. */
const windowOf = (dueAt: Date, until: Date): { dueAt: Date; until: Date } => ({ dueAt, until: until.getTime() > dueAt.getTime() ? until : new Date(dueAt.getTime() + MIN) });

/** The deadline reminder of the ISO week `week`: the class's deadline day (setting `deadlineAt`) at its time, until `deadlineUntil`. */
export function deadlineWindow(set: RemindersSettings, week: string): { dueAt: Date; until: Date } {
  const day = addDays(mondayOfIsoWeek(week), set.deadlineAt.weekday - 1);
  return windowOf(atTime(day, set.deadlineAt.at), atTime(day, set.deadlineUntil));
}

/** The reminder the evening before a lesson of `date` (yyyy-mm-dd). */
export function tomorrowWindow(set: RemindersSettings, date: string): { dueAt: Date; until: Date } {
  const day = addDays(date, -1);
  return windowOf(atTime(day, set.dayBeforeAt), atTime(day, set.dayBeforeUntil));
}

/** The reminder shortly before a session starts: `soonBeforeMin` minutes before it, until it starts. */
export function soonWindow(set: RemindersSettings, s: Pick<SessionRecord, "startAt">): { dueAt: Date; until: Date } {
  return windowOf(new Date(s.startAt.getTime() - set.soonBeforeMin * MIN), s.startAt);
}

/** Whole days from `from` to `to` (both yyyy-mm-dd). */
const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/**
 * A class is new for a session while the session falls less than `newClassWeeks` weeks after the class's start date (Quy trình
 * giáo viên 5). A class with no start date is never new: the bot cannot tell, and says nothing rather than guess.
 */
export function isNewFor(cls: Pick<ClassRecord, "startDate">, set: RemindersSettings, sessionDate: string): boolean {
  if (cls.startDate === undefined) return false;
  const days = daysBetween(cls.startDate, sessionDate);
  return days >= 0 && days < set.newClassWeeks * 7;
}

const pad = (n: number): string => String(n).padStart(2, "0");
export const hhmm = (d: Date): string => `${pad(vnParts(d).hh)}:${pad(vnParts(d).mm)}`;
export const ddmm = (d: Date): string => `${pad(vnParts(d).d)}/${pad(vnParts(d).m)}`;
export const ddmmOfDate = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

/** The class has a lesson in the week that starts on `monday` (planned or held). */
function hasLessons(ctx: Ctx, classId: string, monday: string): boolean {
  const from = atTime(monday, "00:00");
  const to = atTime(addDays(monday, 7), "00:00");
  return ctx.pack.calendar.list(classId, from, to, { status: ["planned", "held"] }).length > 0;
}

// --- the tick -----------------------------------------------------------------------------------------------------------

type Outcome = Awaited<ReturnType<Ctx["pack"]["run"]>>;

/** Starts a reminder as an action (the bus applies mode, approval and idempotency) and records how it ended in the ledger. */
async function start(ctx: Ctx, ledger: StepLedger, key: string, action: string, args: Record<string, unknown>, reason: string): Promise<void> {
  try {
    const out: Outcome = await ctx.pack.run({ action, args, requester: { kind: "scheduler" }, reason });
    if (out.status === "awaiting_confirmation" || out.status === "done" || out.status === "duplicate") ledger.finish(key, "done", out.status);
    else {
      ledger.finish(key, "failed", out.messageEn ?? out.status);
      ctx.log.warn({ key, status: out.status, message: out.messageEn }, "reminder was not started");
    }
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

/** One alert per class per day: nothing is posted to a class that has no single main group, and BQL is told why (not in shadow). */
function alertNoMain(ctx: Ctx, classId: string, what: Bi, why: Bi, mode: Mode, now: Date): void {
  if (mode === "shadow") return;
  const day = `${vnParts(now).y}-${pad(vnParts(now).m)}-${pad(vnParts(now).d)}`;
  ctx.pack.alert({
    level: "warn",
    key: `reminders-no-main:${classId}:${day}`,
    titleVi: `Lớp ${classId} không có đúng một nhóm chính nên Linglot không nhắc được`,
    detailVi: `Linglot không đăng ${what.vi} vào nhóm của lớp ${classId}. ${why.vi}`,
    titleEn: `Class ${classId} has no single main group, so Linglot cannot remind it`,
    detailEn: `Linglot did not post ${what.en} to class ${classId}'s groups. ${why.en}`,
  });
}

async function deadlineStep(ctx: Ctx, cls: ClassRecord, set: RemindersSettings, now: Date, mode: Mode): Promise<void> {
  const ledger = ledgerOf(ctx);
  for (const week of new Set([isoWeekVn(now), isoWeekVn(new Date(now.getTime() - 7 * 24 * HOUR))])) {
    const { dueAt, until } = deadlineWindow(set, week);
    if (now.getTime() < dueAt.getTime() || now.getTime() >= until.getTime() + SKIP_LOOKBACK_MS) continue;
    const monday = mondayOfIsoWeek(week);
    // A class with no lesson that week, and no plan posted for it, has no deadline to remind of.
    if (!hasLessons(ctx, cls.id, monday) && ctx.pack.weeks.get(cls.id, week)?.status !== "posted") continue;
    const key = deadlineKey(cls.id, week);
    if (ledger.claim(key, { dueAt, until, now }) !== "run") continue;
    const main = ctx.pack.classes.mainGroupOf(cls.id);
    if (!main.ok) {
      ledger.finish(key, "failed", main.reason.en);
      alertNoMain(ctx, cls.id, { vi: `nhắc hạn nộp bài tuần ${ddmmOfDate(monday)}`, en: `the homework deadline reminder for the week of ${ddmmOfDate(monday)}` }, main.reason, mode, now);
      continue;
    }
    await start(ctx, ledger, key, DEADLINE_ACTION, { classId: cls.id, isoWeek: week }, `homework deadline reminder ${cls.id} ${week}`);
  }
}

async function sessionSteps(ctx: Ctx, cls: ClassRecord, set: RemindersSettings, now: Date, mode: Mode): Promise<void> {
  const ledger = ledgerOf(ctx);
  // Planned sessions only: a cancelled or superseded one (a changed timetable) gets nothing. Sessions that began up to two hours ago are
  // still looked at, so a reminder missed while the bot was down is recorded as skipped.
  const sessions = ctx.pack.calendar.list(cls.id, new Date(now.getTime() - 2 * HOUR), new Date(now.getTime() + 49 * HOUR), { status: ["planned"] });
  for (const s of sessions) {
    if (!isNewFor(cls, set, s.date)) continue;
    const steps = [
      { key: tomorrowKey(s.id), win: tomorrowWindow(set, s.date), action: TOMORROW_ACTION, what: { vi: `nhắc buổi học ${hhmm(s.startAt)} ngày mai`, en: `the reminder of tomorrow's ${hhmm(s.startAt)} lesson` } },
      { key: soonKey(s.id), win: soonWindow(set, s), action: SOON_ACTION, what: { vi: `nhắc buổi học ${hhmm(s.startAt)} sắp bắt đầu`, en: `the reminder that the ${hhmm(s.startAt)} lesson starts soon` } },
    ];
    for (const { key, win, action, what } of steps) {
      // A session that was added after its reminder's window closed was never due for it.
      if (s.createdAt.getTime() >= win.until.getTime()) continue;
      if (ledger.claim(key, { ...win, now }) !== "run") continue;
      const main = ctx.pack.classes.mainGroupOf(cls.id);
      if (!main.ok) {
        ledger.finish(key, "failed", main.reason.en);
        alertNoMain(ctx, cls.id, what, main.reason, mode, now);
        continue;
      }
      await start(ctx, ledger, key, action, { sessionId: s.id }, `${action} ${s.id}`);
    }
  }
}

/**
 * Once a minute: the Saturday homework reminder of each class and, for the sessions of a new class, the evening-before and the
 * one-hour reminders. The list comes from the calendar each time, so a cancelled or moved session is never reminded at its old time.
 * Each step is claimed in the ledger first: it runs once whatever the restarts, and one whose window closed is skipped, not run late.
 */
export async function tick(ctx: Ctx): Promise<void> {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  const now = ctx.clock.now();
  for (const cls of ctx.pack.classes.list({ status: "active" })) {
    const set = ctx.settings.get<RemindersSettings>(cls.id);
    for (const [name, run] of [
      ["deadline", () => deadlineStep(ctx, cls, set, now, mode)],
      ["sessions", () => sessionSteps(ctx, cls, set, now, mode)],
    ] as const) {
      try {
        await run();
      } catch (err) {
        ctx.log.error({ classId: cls.id, step: name, err: msgOf(err) }, "reminders step failed");
      }
    }
  }
}

