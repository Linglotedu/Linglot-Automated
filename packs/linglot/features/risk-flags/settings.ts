import { z } from "zod";

const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u);

/**
 * Risk flags (feature architecture §6.1; Điều 3.2, 7.1, 11.5, 12.2). Every threshold is here, with its article in
 * `defaults.yaml`; no model decides a flag. Each value may be overridden per class.
 */
export const riskFlagsSettingsSchema = z.object({
  /** How many closed weeks the rules look back over. */
  window: z.number().int().min(2).max(12),
  absent: z.object({
    /** The last held sessions looked at. */
    lastSessions: z.number().int().min(2).max(12),
    /** Missed sessions among them that raise the flag. */
    min: z.number().int().min(1).max(12),
    /** An absence the family told Vinh about still counts (the evidence says it was told). */
    countExcused: z.boolean(),
  }),
  missingWork: z.object({
    /** Closed weeks with an assignment missing that raise the flag. */
    min: z.number().int().min(1).max(8),
    /** A week with an excuse or extension notice from the family does not count (a paused week never does). */
    excuseNotices: z.boolean(),
  }),
  falling: z.object({
    /** Weeks in a row going down (3 = two falls). */
    weeks: z.number().int().min(2).max(8),
    /** The total fall of the Workbook mark, in points (/10). */
    minDrop: z.number().min(0.25).max(10),
    /** The total fall of the K12 level, in levels of Điều 16.1. */
    minLevels: z.number().int().min(1).max(3),
  }),
  noHomework: z.object({
    /** Monday after the week closed: the neutral reminder in the student's private group, from this time … */
    remindAt: hm,
    /** … until this time (a reminder not sent by then is skipped, never sent late). */
    remindUntil: hm,
  }),
  checkOwnWork: z.object({
    /** Homework this many steps (of four) above the student's in-class stars and test results. */
    gapSteps: z.number().int().min(1).max(3),
    /** Items two students' answers must have in common on the same page … */
    sameMinItems: z.number().int().min(3).max(60),
    /** … and wrong answers they must share. */
    sameMinWrong: z.number().int().min(1).max(20),
  }),
  /** A flag closes by itself after this many clean closed weeks (the GV is told). */
  autoCloseWeeks: z.number().int().min(1).max(12),
});

export type RiskFlagsSettings = z.infer<typeof riskFlagsSettingsSchema>;

export const RISK_FLAGS_DEFAULTS: RiskFlagsSettings = {
  window: 4,
  absent: { lastSessions: 4, min: 2, countExcused: true },
  missingWork: { min: 2, excuseNotices: true },
  falling: { weeks: 3, minDrop: 1, minLevels: 1 },
  noHomework: { remindAt: "18:00", remindUntil: "21:30" },
  checkOwnWork: { gapSteps: 2, sameMinItems: 8, sameMinWrong: 2 },
  autoCloseWeeks: 3,
};
