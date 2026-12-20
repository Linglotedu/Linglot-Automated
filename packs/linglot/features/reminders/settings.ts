import { z } from "zod";

/** When the bot reminds a class's main group of its lesson (BS-1 §6). May be overridden per class. */
export const remindersSettingsSchema = z.object({
  /** Minutes before every lesson when the main group is reminded (30). */
  soonBeforeMin: z.number().int().min(1).max(600),
});

export type RemindersSettings = z.infer<typeof remindersSettingsSchema>;

export const REMINDERS_DEFAULTS: RemindersSettings = { soonBeforeMin: 30 };
