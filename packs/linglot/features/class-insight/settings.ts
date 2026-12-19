import { z } from "zod";

/**
 * Staff and management insight and the pre-class brief (feature architecture §4.8; scenarios §3, §5, §6, §8.D). Every value
 * may be overridden per class.
 */
export const classInsightSettingsSchema = z.object({
  progress: z.object({
    /**
     * A class is behind when less than this share of the homework due so far (or within the next `horizonDays`) was handed
     * in: 0.7 = 70 %. Facts only, never a judgement of the class.
     */
    behindBelow: z.number().min(0).max(1),
    /** Homework due within this many days counts already (the nudges' window), so a Wednesday answer sees Friday's work. */
    horizonDays: z.number().int().min(0).max(7),
  }),
  brief: z.object({
    /** The brief reaches the GV by direct message this many minutes before a session (T−30). */
    minutesBefore: z.number().int().min(5).max(240),
    /** Students who joined within this many weeks are named as new. */
    newStudentWeeks: z.number().int().min(1).max(8),
    /**
     * A student's K12 share last week is this much above their latest test (score /10) → one line asking the GV, never an
     * accusation: 0.4 = 40 points.
     */
    aboveGap: z.number().min(0.1).max(1),
    /** How many weeks back the latest test score is looked for. */
    testWeeks: z.number().int().min(1).max(12),
  }),
});

export type ClassInsightSettings = z.infer<typeof classInsightSettingsSchema>;

export const CLASS_INSIGHT_DEFAULTS: ClassInsightSettings = {
  progress: { behindBelow: 0.7, horizonDays: 3 },
  brief: { minutesBefore: 30, newStudentWeeks: 2, aboveGap: 0.4, testWeeks: 4 },
};
