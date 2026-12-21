import { z } from "zod";
import { zTime } from "@linglot/core";

/** Absences and make-up lessons (BS-1 §12 "Kèm bù", §14). Each value may be overridden per class. */
export const makeUpSettingsSchema = z.object({
  /** Lessons missed one after the other from which a make-up lesson is proposed: one for every so many missed. */
  absences: z.number().int().min(2).max(10),
  /** When the attendance is looked at, every day: new proposals, and whether an ill child is back. */
  checkAt: zTime,
  /** When the teachers are reminded of make-up lessons not given yet: every Monday … */
  remindAt: zTime,
  /** … and this many days after the last word about them. */
  remindEveryDays: z.number().int().min(1).max(30),
  /** From when, the day after a lesson, an absent child is sent its recording, content and homework. */
  lessonAt: zTime,
  /** An illness with no end: after so many days, and every so many days again, the teachers are asked whether the child is back. */
  backEveryDays: z.number().int().min(1).max(60),
});

export type MakeUpSettings = z.infer<typeof makeUpSettingsSchema>;

export const MAKE_UP_DEFAULTS: MakeUpSettings = { absences: 2, checkAt: "08:30", remindAt: "08:00", remindEveryDays: 3, lessonAt: "09:00", backEveryDays: 7 };
