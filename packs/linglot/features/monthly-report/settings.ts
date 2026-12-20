import { z } from "zod";

const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u);

/** The monthly report (Điều 17, 18): which day of the month, and the window in which it is sent (never sent late). */
export const monthlyReportSettingsSchema = z.object({
  /** The day of the month the report of the month before is sent (1…28, so every month has it). */
  day: z.number().int().min(1).max(28),
  at: hm,
  until: hm,
});

export type MonthlyReportSettings = z.infer<typeof monthlyReportSettingsSchema>;

export const MONTHLY_REPORT_DEFAULTS: MonthlyReportSettings = { day: 1, at: "08:00", until: "20:00" };
