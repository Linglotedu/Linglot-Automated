import { z } from "zod";

const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u);

/** Midterm and final tests of each class's cycle (Quy trình giáo viên 6, Điều 8, 18). Each value may be overridden per class. */
export const testCyclesSettingsSchema = z.object({
  /** The midterm's session number in the cycle; 0 = half the cycle, rounded up (13 of 26, 10 of 20). */
  midtermAt: z.number().int().min(0).max(60),
  /** The GV is told this many sessions before each test. */
  tellBefore: z.number().int().min(1).max(6),
  /** … this many minutes before that session starts (until it starts). */
  tellMinutesBefore: z.number().int().min(10).max(720),
  /** Days after a test when the GV is reminded once if scores are missing. */
  remindAfterDays: z.number().int().min(1).max(14),
  /** Time of that reminder and of the end-of-cycle line. */
  remindAt: hm,
  /** Days after the final when BQL gets the cycle's line in the control group. */
  reportAfterDays: z.number().int().min(1).max(30),
});

export type TestCyclesSettings = z.infer<typeof testCyclesSettingsSchema>;

export const TEST_CYCLES_DEFAULTS: TestCyclesSettings = { midtermAt: 0, tellBefore: 2, tellMinutesBefore: 60, remindAfterDays: 3, remindAt: "09:00", reportAfterDays: 7 };
