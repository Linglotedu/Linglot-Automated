import { z } from "zod";
import { zTime } from "@linglot/core";
import { DEFAULT_CYCLE_LENGTH } from "../../src/domain/calendar.js";
import { DEFAULT_SHEET_POLICY } from "../../src/sheets/class-sheets.js";

export const timetableSettingsSchema = z.object({
  /** When the sessions of the coming days are generated every day (Vietnam time). */
  generateAt: zTime,
  /** How many days ahead sessions are kept in the calendar. */
  horizonDays: z.number().int().min(1).max(60),
  /** Length of a lesson when a timetable command names none, in minutes. */
  defaultDurationMin: z.number().int().min(15).max(300),
  /** Sessions in a cycle, for a class created by a command; each class may set its own ("khóa 20 buổi"). */
  cycleLength: z.number().int().min(1).max(200),
  /** Sessions in a cycle of a class that starts on or after `newCycleFrom`; an IELTS class has its own number. */
  newCycleLength: z.number().int().min(1).max(200),
  newCycleFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
  /** The title of Vinh's own tab in a class's file. Until `writePeopleTabs` is on he writes nowhere else. */
  ownTab: z.string().min(1).max(60),
  /** Let Vinh write in the teachers' tabs of the class's file (statistics, KẾ HOẠCH). Per class, off by default. */
  writePeopleTabs: z.boolean(),
});

export type TimetableSettings = z.infer<typeof timetableSettingsSchema>;

export const TIMETABLE_DEFAULTS: TimetableSettings = {
  generateAt: "00:05",
  horizonDays: 14,
  defaultDurationMin: 105,
  cycleLength: DEFAULT_CYCLE_LENGTH,
  newCycleLength: 26,
  newCycleFrom: "2026-12-01",
  ownTab: DEFAULT_SHEET_POLICY.ownTab,
  writePeopleTabs: DEFAULT_SHEET_POLICY.writePeopleTabs,
};
