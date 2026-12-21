import { vnDate, vnParts, isoWeekVn, type FeatureCtx, type FeatureDb, type Mode } from "@linglot/core";
import { addDays, vnDay } from "../../src/domain/calendar.js";
import { StepLedger } from "../../src/domain/steps.js";
import { parseHm } from "../../src/domain/text.js";
import type { LinglotServices } from "../../src/services.js";
import type { WeeklyPlanSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "weekly-plan";
/** The folded title of the teachers' plan tab. */
export const PLAN_TAB = "ke hoach";

export const modeOf = (ctx: Ctx, classId?: string): Mode => ctx.pack.modeOf(FEATURE_ID, classId);
export const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));
export const settingsOf = (ctx: Ctx, classId: string): WeeklyPlanSettings => ctx.settings.get<WeeklyPlanSettings>(classId);

/** One ledger per database handle, so the steps this run of the bot claimed are known to it until they finish. */
const ledgers = new WeakMap<FeatureDb, StepLedger>();
export function ledgerOf(ctx: Ctx): StepLedger {
  let l = ledgers.get(ctx.db);
  if (!l) {
    l = new StepLedger(ctx.db, "f_weekly_plan_steps", { clock: ctx.clock, log: ctx.log });
    ledgers.set(ctx.db, l);
  }
  return l;
}

/** The step that copies a class's new week, and the key of the teachers' task to look at it and post it. */
export const copyKey = (classId: string, week: string): string => `plan-copy:${classId}:${week}`;
export const postTaskKey = (classId: string, week: string): string => `${FEATURE_ID}:post:${classId}:${week}`;

/** The Vietnam instant of `hhmm` on `date` (yyyy-mm-dd). */
export function atTime(date: string, hhmm: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hhmm);
  return vnDate(y, m, d, h, min);
}

export const isoWeekOf = (monday: string): string => isoWeekVn(atTime(monday, "12:00"));
/** The Monday of the week `now` is in. */
export const thisMonday = (now: Date): string => addDays(vnDay(now), 1 - vnParts(now).weekday);
/** "28/12" of 2026-12-28. */
export const ddmmOf = (date: string): string => `${date.slice(8)}/${date.slice(5, 7)}`;
/** A cell on one line, for a message. */
export const oneLine = (text: string): string => text.split(/\s*\n\s*/u).filter((l) => l !== "").join("; ");
/** The link people open the class's file with. */
export const linkOf = (sheetId: string): string => `https://docs.google.com/spreadsheets/d/${sheetId}/edit`;
