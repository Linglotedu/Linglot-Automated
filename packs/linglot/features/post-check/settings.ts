import { z } from "zod";
import { zTime, zWeekday } from "@linglot/core";

/** The weekly check of what the staff posted in the main groups (BS-9): the limits the management set, and when its tables go out. */
export const postCheckSettingsSchema = z.object({
  /** The extra homework and the plan of a week are in the main group by then, before the week begins (Sunday 11:00). */
  homework: z.object({ weekday: zWeekday, by: zTime }),
  /** The homework statistics of a week are in the main group by then, after it ended (Monday 13:00). */
  results: z.object({ weekday: zWeekday, by: zTime }),
  /** A table goes out so many minutes after its limit. */
  afterMinutes: z.number().int().min(0).max(180),
  /** Once more at this time of the same day, when a class had something missing. */
  again: zTime,
  /** A lesson report is on time within `onTimeHours` of the lesson's end, fairly so within `fairHours`, and late after that. */
  report: z.object({ onTimeHours: z.number().min(0.5).max(24), fairHours: z.number().min(0.5).max(48) }),
});

export type PostCheckSettings = z.infer<typeof postCheckSettingsSchema>;

export const POST_CHECK_DEFAULTS: PostCheckSettings = {
  homework: { weekday: 7, by: "11:00" },
  results: { weekday: 1, by: "13:00" },
  afterMinutes: 10,
  again: "20:00",
  report: { onTimeHours: 3, fairHours: 8 },
};
