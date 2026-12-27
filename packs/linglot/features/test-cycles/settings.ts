import { z } from "zod";
import { zTime } from "@linglot/core";

/**
 * The milestones of a class's course. 0 follows the class's own course length, so a course of 20 sessions has its
 * midterm at 10, its final at 20 and the fees from 19. Each value may be overridden per class.
 */
export const testCyclesSettingsSchema = z.object({
  /** The midterm's session number while neither the plan nor a teacher says when; 0 = half the course, rounded up (12 of 24). */
  midtermAt: z.number().int().min(0).max(60),
  /** The final's session number, likewise; 0 = the last session (24 of 24). */
  finalAt: z.number().int().min(0).max(60),
  /** Time of everything here: the exam questions and reminders, and the fees. */
  askAt: zTime,
  /** The session from which the owner is reminded of the next fees; 0 = the last but one (23 of 24). */
  feesAt: z.number().int().min(0).max(60),
  /** Who is reminded: a member of the management by their Zalo id, alone; "" = the operations group. */
  feesTo: z.string().max(40),
  /** Days between two reminders of the same class's fees. */
  feesEveryDays: z.number().int().min(1).max(30),
});

export type TestCyclesSettings = z.infer<typeof testCyclesSettingsSchema>;

export const TEST_CYCLES_DEFAULTS: TestCyclesSettings = { midtermAt: 0, finalAt: 0, askAt: "08:00", feesAt: 0, feesTo: "", feesEveryDays: 5 };
