import { z } from "zod";
import { zTime } from "@linglot/core";

export const notebookSettingsSchema = z.object({
  /** Questions to the same person within this many minutes go out as one message. */
  batchMinutes: z.number().int().min(0).max(60),
  /** No answer for this many minutes of working time: the first follow-up. */
  followUpAfterMinutes: z.number().int().min(30).max(720),
  /** The second follow-up: the next day from this time. */
  nextDayAt: zTime,
  /** Still no answer for this many minutes of working time after that: the operations group is told, once. */
  escalateAfterMinutes: z.number().int().min(30).max(1440),
  /** Nobody is asked or reminded between these times. */
  nightFrom: zTime,
  nightTo: zTime,
  /** After somebody answered a family's question through him, he offers to keep the answer for the class. */
  offerAfterRelay: z.boolean(),
  /** How many days an answer kept that way is used. */
  keepDays: z.number().int().min(1).max(365),
});

export type NotebookSettings = z.infer<typeof notebookSettingsSchema>;

export const NOTEBOOK_DEFAULTS: NotebookSettings = {
  batchMinutes: 2,
  followUpAfterMinutes: 180,
  nextDayAt: "09:00",
  escalateAfterMinutes: 180,
  nightFrom: "22:30",
  nightTo: "07:00",
  offerAfterRelay: true,
  keepDays: 90,
};
