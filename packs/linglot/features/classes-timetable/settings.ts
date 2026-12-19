import { z } from "zod";
import { zTime } from "@linglot/core";
import { DEFAULT_CYCLE_LENGTH } from "../../src/domain/calendar.js";

export const timetableSettingsSchema = z.object({
  /** When the sessions of the coming days are generated every day (Vietnam time). */
  generateAt: zTime,
  /** How many days ahead sessions are kept in the calendar. */
  horizonDays: z.number().int().min(1).max(60),
  /** Length of a lesson when a timetable command names none, in minutes. */
  defaultDurationMin: z.number().int().min(15).max(300),
  /** Sessions in a cycle, for a class created by a command; each class may set its own ("khóa 20 buổi"). */
  cycleLength: z.number().int().min(1).max(200),
});

export type TimetableSettings = z.infer<typeof timetableSettingsSchema>;

export const TIMETABLE_DEFAULTS: TimetableSettings = {
  generateAt: "00:05",
  horizonDays: 14,
  defaultDurationMin: 105,
  cycleLength: DEFAULT_CYCLE_LENGTH,
};
