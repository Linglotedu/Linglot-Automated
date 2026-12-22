import { z } from "zod";

/** How homework arriving in the family groups is grouped and recognised (TA-6a, feature design §4.1). Per class. */
export const submissionsSettingsSchema = z.object({
  /** Photos, files and links from the same student within this many minutes of the last one are one burst, looked at together (2). */
  burstMinutes: z.number().int().min(1).max(30),
  /** Below this certainty the rules ask the vision tier which assignment the pages are for (0.7). */
  minConfidence: z.number().min(0).max(1),
  /** How many pages of one burst the vision tier looks at, all in one call; the rest stay where the rules put them (20). */
  visionPages: z.number().int().min(1).max(40),
  /** A neat notebook or corrections book gets one kind line in the child's private group (BS-1 §9). */
  praiseNeat: z.boolean(),
  /** How sure the vision tier must be before a book is called neat (0.8). */
  neatConfidence: z.number().min(0).max(1),
});

export type SubmissionsSettings = z.infer<typeof submissionsSettingsSchema>;

export const SUBMISSIONS_DEFAULTS: SubmissionsSettings = { burstMinutes: 2, minConfidence: 0.7, visionPages: 20, praiseNeat: true, neatConfidence: 0.8 };
