import { z } from "zod";
import { zTime } from "@linglot/core";

/**
 * The Monday stats of each class (TA-7, TA-8, Điều 14.4, Điều 16; feature architecture §4.5). The week closes on its
 * Sunday at `weekClosesAt`; every other time is on the Monday after it. Every value may be overridden per class.
 */
export const weeklyStatsSettingsSchema = z.object({
  /** Sunday: the week closes; work received from then on counts in a later week (21:00). Read by the submissions service too. */
  weekClosesAt: zTime,
  /** Monday: the draft goes to the class's GV for approval (08:00). */
  draftAt: zTime,
  /** Monday: the GV is reminded when the draft still waits (11:00). */
  reminderAt: zTime,
  /** Monday: the management decides when the GV has not approved (11:45). */
  bqlAt: zTime,
  /** Monday: nothing is posted from this time on (12:00, Điều 14.4). */
  deadline: zTime,
  /** The THỐNG KÊ columns: each kind of homework with a column in the table, when the week has such work. */
  kinds: z.object({
    workbook: z.boolean(),
    k12: z.boolean(),
    shadowing: z.boolean(),
    summary: z.boolean(),
    notebook: z.boolean(),
  }),
  /** Each student with a K12 "Rất tốt" gets a praise message in the family's private group when the stats are posted (Điều 16.1). */
  praise: z.boolean(),
});

export type WeeklyStatsSettings = z.infer<typeof weeklyStatsSettingsSchema>;

export const WEEKLY_STATS_DEFAULTS: WeeklyStatsSettings = {
  weekClosesAt: "21:00",
  draftAt: "08:00",
  reminderAt: "11:00",
  bqlAt: "11:45",
  deadline: "12:00",
  kinds: { workbook: true, k12: true, shadowing: true, summary: true, notebook: true },
  praise: true,
};
