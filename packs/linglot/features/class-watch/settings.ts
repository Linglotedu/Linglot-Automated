import { z } from "zod";

const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u);

/** GV rotation (Điều 7.4) and new students' first weeks (Điều 7.5, 12.3). Each value may be overridden per class. */
export const classWatchSettingsSchema = z.object({
  rotation: z.object({
    /** The day (1 = Monday … 7 = Sunday) the GV is told this week's student, from `at` until `until`. */
    weekday: z.number().int().min(1).max(7),
    at: hm,
    until: hm,
    /** A student counts as new, and is picked first, for this many days after joining. */
    newDays: z.number().int().min(1).max(60),
    /** A turn not done when the week closes is a fact for BQL (Chương VI), unless the student handed in nothing. */
    lapse: z.boolean(),
  }),
  newStudents: z.object({
    /** Days after joining that the GV gets the daily line. */
    days: z.number().int().min(1).max(60),
    /** The daily line, from `at` until `until` (not sent late). */
    at: hm,
    until: hm,
  }),
});

export type ClassWatchSettings = z.infer<typeof classWatchSettingsSchema>;

export const CLASS_WATCH_DEFAULTS: ClassWatchSettings = {
  rotation: { weekday: 1, at: "08:00", until: "12:00", newDays: 14, lapse: true },
  newStudents: { days: 14, at: "20:00", until: "22:00" },
};
