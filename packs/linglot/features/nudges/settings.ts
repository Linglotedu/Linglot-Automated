import { z } from "zod";
import { zTime, zWeekday } from "@linglot/core";

/**
 * Nudges to students with homework missing (TA-3, feature architecture §4.3). Every value may be overridden per class. A
 * round missed past its closing time is skipped and named in the morning message, never sent late.
 */
export const nudgesSettingsSchema = z.object({
  /** The rounds of the week: weekday (1 = Monday … 7 = Sunday), the time it starts and the time it closes (Tuesday and Thursday 19:00, Saturday 17:00). */
  rounds: z.array(z.object({ weekday: zWeekday, at: zTime, until: zTime })).max(7),
  /** A round nudges for assignments due within this many days of it (3). */
  withinDays: z.number().int().min(1).max(7),
  /** The same assignment is never nudged to the same student twice within this many hours (48). */
  repeatHours: z.number().int().min(12).max(168),
  /**
   * The kinds of homework Vinh can see arrive (feature architecture §4.4): only these are nudged or named in a class
   * reminder, so a student is never told to hand in what Vinh has no way of noticing.
   */
  kinds: z.object({
    workbook: z.boolean(),
    k12: z.boolean(),
    shadowing: z.boolean(),
    summary: z.boolean(),
    notebook: z.boolean(),
    workbook_fix: z.boolean(),
    writing_fix: z.boolean(),
    supplementary: z.boolean(),
    test: z.boolean(),
  }),
});

export type NudgesSettings = z.infer<typeof nudgesSettingsSchema>;

export const NUDGES_DEFAULTS: NudgesSettings = {
  rounds: [
    { weekday: 2, at: "19:00", until: "21:00" },
    { weekday: 4, at: "19:00", until: "21:00" },
    { weekday: 6, at: "17:00", until: "20:00" },
  ],
  withinDays: 3,
  repeatHours: 48,
  kinds: { workbook: true, k12: true, shadowing: true, summary: true, notebook: true, workbook_fix: true, writing_fix: true, supplementary: true, test: false },
};
