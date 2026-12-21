import { z } from "zod";

const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u);

/** The students a class's teacher marks by hand each week (Điều 7.4). Each value may be overridden per class. */
export const handMarkedSettingsSchema = z.object({
  /** How many students a week (the rules ask for at least one). */
  perWeek: z.number().int().min(1).max(2),
  /** The day (1 = Monday … 7 = Sunday) the teachers are told, from `at` until `until`. */
  weekday: z.number().int().min(1).max(7),
  at: hm,
  until: hm,
  /** A student counts as new, and is picked first, for this many days after joining. */
  newDays: z.number().int().min(1).max(60),
  /** A turn not done when the week closes is a fact for the management (Chương VI), unless the student handed in nothing. */
  lapse: z.boolean(),
});

export type HandMarkedSettings = z.infer<typeof handMarkedSettingsSchema>;

export const HAND_MARKED_DEFAULTS: HandMarkedSettings = { perWeek: 1, weekday: 1, at: "08:00", until: "12:00", newDays: 14, lapse: false };
