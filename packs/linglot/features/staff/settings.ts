import { z } from "zod";
import { zTime } from "@linglot/core";

export const staffSettingsSchema = z.object({
  /** When the bot checks, every day, which staff it could not reach by direct message (Vietnam time). */
  reachabilityAt: zTime,
  /** Working hours of a person nobody set them for (HH:mm, Vietnam time). */
  defaultHours: z.object({ from: zTime, to: zTime }),
});

export type StaffSettings = z.infer<typeof staffSettingsSchema>;

export const STAFF_DEFAULTS: StaffSettings = {
  reachabilityAt: "08:00",
  defaultHours: { from: "08:00", to: "21:30" },
};
