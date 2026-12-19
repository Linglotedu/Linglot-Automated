import { z } from "zod";
import { zTime } from "@linglot/core";

export const timetableSettingsSchema = z.object({
  /** When the sessions of the coming days are generated every day (Vietnam time). */
  generateAt: zTime,
  /** How many days ahead sessions are kept in the calendar. */
  horizonDays: z.number().int().min(1).max(60),
  /** Length of a lesson when a timetable command names none, in minutes. */
  defaultDurationMin: z.number().int().min(15).max(300),
  /** Sessions in a cycle (Điều 8: a test every 26 sessions), for a class created by a command. */
  cycleLength: z.number().int().min(1).max(200),
});

export type TimetableSettings = z.infer<typeof timetableSettingsSchema>;

export const TIMETABLE_DEFAULTS: TimetableSettings = {
  generateAt: "00:05",
  horizonDays: 14,
  defaultDurationMin: 105,
  cycleLength: 26,
};
