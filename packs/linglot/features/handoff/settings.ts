import { z } from "zod";

/**
 * Handing family messages to people (feature architecture §4.6–§4.7). Times are minutes of working time: only the hours
 * of the class's GV count (staff working hours, 08:00–21:30 by default).
 */
export const handoffSettingsSchema = z.object({
  /** A family member's question in a family or class group with no reply from staff or Vinh for this long goes to a person. */
  watchAfterMinutes: z.number().int().min(15).max(480),
  /** A handed-off question nobody answered for this long goes to the management, once. */
  escalateAfterMinutes: z.number().int().min(15).max(480),
  /** An absence or an excuse pauses the child's homework nudges for this many hours. */
  pauseHours: z.number().int().min(0).max(168),
  /** How many earlier lines of the thread the person asked sees (only what the archive kept). */
  contextMessages: z.number().int().min(0).max(20),
  /** A stranger's direct message gets one line and an alert to the management (Q-12 decides; off until then). */
  leads: z.boolean(),
});

export type HandoffSettings = z.infer<typeof handoffSettingsSchema>;

export const HANDOFF_DEFAULTS: HandoffSettings = { watchAfterMinutes: 120, escalateAfterMinutes: 120, pauseHours: 48, contextMessages: 10, leads: false };
