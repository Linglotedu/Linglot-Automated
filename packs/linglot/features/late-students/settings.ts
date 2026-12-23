import { z } from "zod";

/**
 * When Vinh acts on a teacher's attendance message and when he gives up waiting. Every value may be overridden per class.
 */
export const lateStudentsSettingsSchema = z.object({
  /** A teacher's "vắng" or "muộn" counts from this many minutes before the lesson starts until it ends (15). */
  startsBeforeMin: z.number().int().min(0).max(120),
  /** Minutes after the message to the child without an answer or a "vào rồi" before the teacher group is told (10). */
  silenceMin: z.number().int().min(1).max(120),
  /** A message read later than this many minutes after it was written (the bot was down) is left alone (20). */
  maxAgeMin: z.number().int().min(1).max(240),
  /** Minutes before a lesson when the teacher group is told who asked to be away (15); 0: never. */
  excusedBeforeMin: z.number().int().min(0).max(240),
});

export type LateStudentsSettings = z.infer<typeof lateStudentsSettingsSchema>;

export const LATE_STUDENTS_DEFAULTS: LateStudentsSettings = {
  startsBeforeMin: 15,
  silenceMin: 10,
  maxAgeMin: 20,
  excusedBeforeMin: 15,
};
