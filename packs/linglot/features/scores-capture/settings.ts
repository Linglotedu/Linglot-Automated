import { z } from "zod";

/** How result screenshots are read (feature design §4.2). Per class. */
export const scoresCaptureSettingsSchema = z.object({
  /** How many screenshots of one submission the vision tier reads, at most (2). */
  visionPages: z.number().int().min(1).max(5),
});

export type ScoresCaptureSettings = z.infer<typeof scoresCaptureSettingsSchema>;

export const SCORES_CAPTURE_DEFAULTS: ScoresCaptureSettings = { visionPages: 2 };
