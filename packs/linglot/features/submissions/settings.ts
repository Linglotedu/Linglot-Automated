import { z } from "zod";

/** How homework arriving in the family groups is grouped and recognised (TA-6a, feature design §4.1). Per class. */
export const submissionsSettingsSchema = z.object({
  /** Photos and files from the same student within this many minutes of the last one are one submission (2). */
  burstMinutes: z.number().int().min(1).max(30),
  /** Below this certainty the rules ask the vision tier which assignment the pages are for (0.7). */
  minConfidence: z.number().min(0).max(1),
  /** How many photos of a submission the vision tier looks at, at most (3). */
  visionPages: z.number().int().min(1).max(10),
  /** A neat notebook or corrections book gets one kind line in the child's private group (BS-1 §9). */
  praiseNeat: z.boolean(),
  /** How sure the vision tier must be before a book is called neat (0.8). */
  neatConfidence: z.number().min(0).max(1),
});

export type SubmissionsSettings = z.infer<typeof submissionsSettingsSchema>;

export const SUBMISSIONS_DEFAULTS: SubmissionsSettings = { burstMinutes: 2, minConfidence: 0.7, visionPages: 3, praiseNeat: true, neatConfidence: 0.8 };
