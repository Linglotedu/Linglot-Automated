import { z } from "zod";
import { zTime, zWeekday } from "@linglot/core";

/**
 * When the bot reminds a class's main group (TA-5, GV-5). Every value may be overridden per class. A reminder missed past its
 * closing time is skipped and reported, never posted late.
 */
export const remindersSettingsSchema = z.object({
  /** The weekday (1 = Monday … 7 = Sunday) and time of the homework deadline reminder (Saturday 17:00). */
  deadlineAt: z.object({ weekday: zWeekday, at: zTime }),
  /** The deadline reminder is skipped after this time of the same day (20:00). */
  deadlineUntil: zTime,
  /** A class is new while its lesson is less than this many weeks (× 7 days) after the class's start date; only new classes get the session reminders. */
  newClassWeeks: z.number().int().min(0).max(52),
  /** The evening before a lesson of a new class the main group is reminded of it (20:00). */
  dayBeforeAt: zTime,
  /** That reminder is skipped after this time of the same evening (21:00). */
  dayBeforeUntil: zTime,
  /** Minutes before a lesson of a new class when the main group is reminded that it starts soon (60). */
  soonBeforeMin: z.number().int().min(1).max(600),
});

export type RemindersSettings = z.infer<typeof remindersSettingsSchema>;

export const REMINDERS_DEFAULTS: RemindersSettings = {
  deadlineAt: { weekday: 6, at: "17:00" },
  deadlineUntil: "20:00",
  newClassWeeks: 4,
  dayBeforeAt: "20:00",
  dayBeforeUntil: "21:00",
  soonBeforeMin: 60,
};
