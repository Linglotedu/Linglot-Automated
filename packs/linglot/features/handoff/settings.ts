import { z } from "zod";

/**
 * Handing family messages to people. Times are minutes of working time: only the hours
 * of the class's GV count (staff working hours, 06:00–23:30 by default).
 */
export const handoffSettingsSchema = z.object({
  /** A family member's question in a family or class group with no reply from staff or Vinh for this long goes to a person. */
  watchAfterMinutes: z.number().int().min(15).max(480),
  /** Still nobody answered this long after the main teacher was reminded: the management is asked, once, for every class in one message. */
  escalateAfterMinutes: z.number().int().min(15).max(480),
  /** The class's main teacher is reminded of handed-off questions nobody answered for this long, once, by tag, in one message. */
  remindAfterMinutes: z.number().int().min(15).max(480),
  /** How many earlier lines of the thread the person asked sees (only what the archive kept). */
  contextMessages: z.number().int().min(0).max(20),
});

export type HandoffSettings = z.infer<typeof handoffSettingsSchema>;

export const HANDOFF_DEFAULTS: HandoffSettings = { watchAfterMinutes: 120, escalateAfterMinutes: 120, remindAfterMinutes: 180, contextMessages: 10 };
