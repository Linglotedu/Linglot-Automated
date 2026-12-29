import { z } from "zod";

/** Marking Workbooks (BS-1 §8). Per class. */
export const gradingSettingsSchema = z.object({
  /** An answer read with a confidence below this is marked like any other, and the teachers are told which one it is (BS-7). */
  unsureBelow: z.number().min(0).max(1),
  /** At most this many pages of one PDF are graded; the student is told about the rest. */
  maxPdfPages: z.number().int().min(1).max(30),
  /** Strict spelling (Q-17): only the key's own answers count; off, one wrong letter is allowed in a word of five or more. */
  strictSpelling: z.boolean(),
  /**
   * The comment under the marked work: `none`, the teacher writes it (cô Hà, 25/12/2026); `persona`, Vinh writes it ("thầy"); `teacher`, Vinh
   * writes it in the class teacher's voice ("cô", or their own title). What a teacher gave him to write there is shown in any case.
   */
  commentVoice: z.enum(["none", "teacher", "persona"]),
  /** The marked pages go to the teacher group this long after the last photo, answer of the student, or answer key. */
  sendAfterMin: z.number().int().min(0).max(24 * 60),
  /** Marked pages no teacher passed on this long after they were sent: one reminder per class, naming the students. */
  returnReminderAfterMin: z.number().int().min(10).max(48 * 60),
  /** A question to the student (an unclear answer, a blurred photo) is waited for this long; then the work goes to the teachers as he marked it. */
  childAnswerHours: z.number().int().min(1).max(72),
  /** So many marked pages stay for good, without a name, to try other models on (`test-pages.ts`); 0: none. Not per class. */
  testPages: z.number().int().min(0).max(2000),
});

export type GradingSettings = z.infer<typeof gradingSettingsSchema>;

export const GRADING_DEFAULTS: GradingSettings = {
  unsureBelow: 0.8,
  maxPdfPages: 20,
  strictSpelling: true,
  commentVoice: "none",
  sendAfterMin: 30,
  returnReminderAfterMin: 120,
  childAnswerHours: 12,
  testPages: 500,
};
