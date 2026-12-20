import { z } from "zod";

/**
 * Staff and management insight (feature architecture §4.8; scenarios §3, §5, §6, §8.D). Every value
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
});

export type ClassInsightSettings = z.infer<typeof classInsightSettingsSchema>;

export const CLASS_INSIGHT_DEFAULTS: ClassInsightSettings = {
  progress: { behindBelow: 0.7, horizonDays: 3 },
};
