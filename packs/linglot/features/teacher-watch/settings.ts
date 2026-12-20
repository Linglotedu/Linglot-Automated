import { z } from "zod";
import { zTime } from "@linglot/core";

/** Every value may be overridden per class. */
export const watchSettingsSchema = z.object({
  /** Minutes before the lesson when the GV gets a DM if no Zoom link was posted (T−15). */
  linkNudgeBeforeMin: z.number().int().min(1).max(180),
  /** Minutes before the lesson when BQL is alerted if there is still no link (T−5). */
  linkAlertBeforeMin: z.number().int().min(0).max(180),
  /** At the alert, also post the class's fixed Zoom link to its main group (off until cô Hà answers F-8). */
  postFixedLinkAtT5: z.boolean(),
  /** Minutes after the lesson ends when the GV is asked for the lesson report (Task 7). */
  reportNudgeAfterMin: z.number().int().min(1).max(1440),
  /** Minutes after the lesson ends when a missing report becomes a fact for BQL (Task 7). */
  reportLateAfterMin: z.number().int().min(1).max(1440),
  /** When the class sheet is checked for the previous day's GV CHÍNH block and attendance (Task 8, Vietnam time). */
  sheetCheckAt: zTime,
});

export type WatchSettings = z.infer<typeof watchSettingsSchema>;

export const WATCH_DEFAULTS: WatchSettings = {
  linkNudgeBeforeMin: 15,
  linkAlertBeforeMin: 5,
  postFixedLinkAtT5: false,
  reportNudgeAfterMin: 120,
  reportLateAfterMin: 180,
  sheetCheckAt: "08:00",
};
