import { z } from "zod";
import { zTime, zWeekday } from "@linglot/core";

/**
 * The Friday progress table in each class's main group (TA-4, feature architecture §4.4). Every value may be overridden per
 * class. A table missed past its closing time is skipped and named in the morning message, never posted late.
 */
export const fridayProgressSettingsSchema = z.object({
  /** The weekday (1 = Monday … 7 = Sunday) and time the table is posted (Friday 19:00). */
  postAt: z.object({ weekday: zWeekday, at: zTime }),
  /** Nothing is posted after this time of the same day (21:00, before quiet hours). */
  until: zTime,
  /** From this time of that day, a table a staff member of the class posts in the main group counts as the step done by a person (12:00). */
  byPersonFrom: zTime,
  /**
   * The kinds of homework Vinh can see arrive (feature architecture §4.4): only these get a column, so no student is marked
   * ❌ for work Vinh has no way of noticing.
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

export type FridayProgressSettings = z.infer<typeof fridayProgressSettingsSchema>;

export const FRIDAY_PROGRESS_DEFAULTS: FridayProgressSettings = {
  postAt: { weekday: 5, at: "19:00" },
  until: "21:00",
  byPersonFrom: "12:00",
  kinds: { workbook: true, k12: true, shadowing: true, summary: true, notebook: true, workbook_fix: true, writing_fix: true, supplementary: true, test: false },
};
