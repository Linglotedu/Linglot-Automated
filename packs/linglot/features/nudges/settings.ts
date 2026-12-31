import { z } from "zod";
import { zTime, zWeekday } from "@linglot/core";

/** When a message starts going out and when it is too late for it. */
const window = { at: zTime, until: zTime };

/**
 * Chasing homework in the private groups. Every value may be overridden per class. A message whose window
 * closed before it went is dropped, never sent late.
 */
export const nudgesSettingsSchema = z.object({
  /** One message a day naming all that is due today or still missing (Monday to Friday 19:30). */
  daily: z.object({ weekdays: z.array(zWeekday).max(7), ...window }),
  /** Asked again about TAK12 and web work nobody has reported, the same evening. On no day by default: the management wants one reminder a day (23/12). */
  again: z.object({ weekdays: z.array(zWeekday).max(7), ...window }),
  /** Each child's list right after the Friday table, only to those the day's message did not reach; `at`: without a table by then, the list goes anyway. */
  friday: z.object(window),
  /** The same message to every private group on Saturday morning. */
  saturday: z.object(window),
  /** Sunday morning, only to those still missing something. */
  sunday: z.object(window),
  /** A lesson on Saturday from this time on: its Workbook is due the next day, and the children are told once it is set. */
  saturdayClassFrom: zTime,
  /** For a Workbook on the homework site the message says where it is done: only once the class has been told about the site. A photo in the group counts as well. */
  nameSite: z.boolean(),
  /** The kinds of homework asked about. */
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
  daily: { weekdays: [1, 2, 3, 4, 5], at: "19:30", until: "21:00" },
  again: { weekdays: [], at: "21:30", until: "22:30" },
  friday: { at: "21:00", until: "23:00" },
  saturday: { at: "08:00", until: "11:00" },
  sunday: { at: "09:00", until: "12:00" },
  saturdayClassFrom: "17:00",
  nameSite: false,
  kinds: { workbook: true, k12: true, shadowing: true, summary: true, notebook: true, workbook_fix: true, writing_fix: true, supplementary: true, test: false },
};
