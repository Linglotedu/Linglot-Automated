import { z } from "zod";
import { zTime, zWeekday } from "@linglot/core";

/** A weekday (1 = Monday … 7 = Sunday) and a time of day, Vietnam time. */
const dayTime = z.object({ weekday: zWeekday, at: zTime });

/**
 * The week's rhythm. Every day-and-time counts back from the Monday of the coming week W: weekday 4 is the Thursday
 * before it, weekday 7 the Sunday before it. Every value may be overridden per class.
 */
export const weeklyPlanSettingsSchema = z.object({
  /** The GV is asked for supplementary work (Thursday 20:00). */
  askAt: dayTime,
  /** The reminder, only when nothing came and the GV did not say there is none (Friday 20:00). */
  askReminderAt: dayTime,
  /** The plan is drafted and sent to the GV for approval (Saturday 18:00). */
  draftAt: dayTime,
  /** The approved plan is posted to the main group (Sunday 08:00; Task 10). */
  postAt: dayTime,
  /** The GV is reminded when the plan is still not approved (Sunday 09:00; Task 10). */
  gvReminderAt: dayTime,
  /** BQL is asked whether to post without the supplementary work (Sunday 09:30; Task 10). */
  bqlDecisionAt: dayTime,
  /** Nothing is posted after this (Sunday 10:00, Điều 13.1). */
  deadline: dayTime,
  /** The time of the Saturday that closes the week's homework. */
  saturdayDeadline: zTime,
  /** A class that gives K12 or the Workbook on another weekday than the default (rule F-1). */
  dueOverrides: z.object({ k12: zWeekday.optional(), workbook: zWeekday.optional() }).optional(),
});

export type WeeklyPlanSettings = z.infer<typeof weeklyPlanSettingsSchema>;

export const WEEKLY_PLAN_DEFAULTS: WeeklyPlanSettings = {
  askAt: { weekday: 4, at: "20:00" },
  askReminderAt: { weekday: 5, at: "20:00" },
  draftAt: { weekday: 6, at: "18:00" },
  postAt: { weekday: 7, at: "08:00" },
  gvReminderAt: { weekday: 7, at: "09:00" },
  bqlDecisionAt: { weekday: 7, at: "09:30" },
  deadline: { weekday: 7, at: "10:00" },
  saturdayDeadline: "23:59",
};
