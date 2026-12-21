import { z } from "zod";
import { zTime, zWeekday } from "@linglot/core";

/**
 * The provisional table of Friday evening in each class's main group (BS-1 §6, §10). Every value may be overridden per
 * class. A table missed past its closing time is skipped and named in the morning message, never posted late.
 */
export const fridayProgressSettingsSchema = z.object({
  /** The weekday (1 = Monday … 7 = Sunday) and time the table is posted (Friday 20:30). */
  postAt: z.object({ weekday: zWeekday, at: zTime }),
  /** Nothing is posted after this time of the same day (22:30). */
  until: zTime,
  /** From this time of that day, a table a staff member of the class posts in the main group counts as the step done by a person (12:00). */
  byPersonFrom: zTime,
  /** The kinds of homework Vinh follows: a column of the table where it has one, and what other features count as homework. */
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
  postAt: { weekday: 5, at: "20:30" },
  until: "22:30",
  byPersonFrom: "12:00",
  kinds: { workbook: true, k12: true, shadowing: true, summary: true, notebook: true, workbook_fix: true, writing_fix: true, supplementary: true, test: false },
};
