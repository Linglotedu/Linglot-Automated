import { z } from "zod";
import { zTime, zWeekday } from "@linglot/core";

/**
 * The staff meeting (Điều 5.1: 21:30 on Tuesday evening, when called). The reminders and the excuses list are posted before the
 * meeting starts and never after it.
 */
export const meetingsSettingsSchema = z.object({
  /** The weekday (1 = Monday … 7 = Sunday) of the meeting (Tuesday). */
  weekday: zWeekday,
  /** When the meeting starts (21:30). */
  at: zTime,
  /** The two reminders to the staff group, in the order reminder-1 and reminder-2 (20:30 and 21:20). */
  reminders: z.tuple([zTime, zTime]),
  /** When the control room gets the list of the staff who asked for permission (21:25). */
  excusesAt: zTime,
});

export type MeetingsSettings = z.infer<typeof meetingsSettingsSchema>;

export const MEETINGS_DEFAULTS: MeetingsSettings = {
  weekday: 2,
  at: "21:30",
  reminders: ["20:30", "21:20"],
  excusesAt: "21:25",
};
