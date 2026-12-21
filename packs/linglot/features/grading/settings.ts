import { z } from "zod";

/** Marking Workbooks (BS-1 §8). Per class, except the level gate. */
export const gradingSettingsSchema = z.object({
  /** An answer read with a confidence below this is "unclear" (never wrong): the student is asked, else the teacher decides. */
  unsureBelow: z.number().min(0).max(1),
  /** At most this many pages of one PDF are graded; the student is told about the rest. */
  maxPdfPages: z.number().int().min(1).max(30),
  /** Strict spelling (Q-17): only the key's own answers count; off, one wrong letter is allowed in a word of five or more. */
  strictSpelling: z.boolean(),
  /** Whose voice the comment is in: `persona` is Vinh's ("thầy"), `teacher` the class teacher's ("cô", or their own title). */
  commentVoice: z.enum(["teacher", "persona"]),
  /** The marked pages go to the teacher group this long after the last photo, answer of the student, or answer key. */
  sendAfterMin: z.number().int().min(0).max(24 * 60),
  /** Marked pages no teacher passed on this long after they were sent: one reminder per class, naming the students. */
  returnReminderAfterMin: z.number().int().min(10).max(48 * 60),
  /** A question to the student (an unclear answer, a blurred photo) is waited for this long; then the page goes out with "?". */
  childAnswerHours: z.number().int().min(1).max(72),
  /**
   * The level gate: a level's marked pages reach its teachers only once the eval set (`grading-eval`) agreed on at least
   * `evalItems` of the items on at least `evalPages` pages; until then they stay drafts. Not per class: a level passes or not.
   */
  gate: z.object({ evalItems: z.number().min(0.5).max(1), evalPages: z.number().int().min(1).max(1000) }),
});

export type GradingSettings = z.infer<typeof gradingSettingsSchema>;

export const GRADING_DEFAULTS: GradingSettings = {
  unsureBelow: 0.8,
  maxPdfPages: 10,
  strictSpelling: true,
  commentVoice: "persona",
  sendAfterMin: 30,
  returnReminderAfterMin: 120,
  childAnswerHours: 12,
  gate: { evalItems: 0.98, evalPages: 30 },
};
