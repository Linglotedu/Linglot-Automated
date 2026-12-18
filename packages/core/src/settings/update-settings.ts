import { z } from "zod";
import { type SettingsRegistry, zTime } from "./settings.js";

/**
 * The machine installs new releases by itself every day at `autoAt` (Vietnam time), through the launcher's updater
 * (backup, migrate, 5-minute watch, rollback). `auto: false` pauses it; "Cập nhật bây giờ" still works. The bot
 * hands both to the launcher in `data/health.json`.
 */
export const updateSettingsSchema = z.object({
  auto: z.boolean(),
  autoAt: zTime,
});
export type UpdateSettings = z.infer<typeof updateSettingsSchema>;
export const UPDATE_SETTINGS_DEFAULTS: UpdateSettings = { auto: true, autoAt: "03:00" };
export const UPDATES_SCOPE = "updates";

export function registerUpdateSettings(registry: SettingsRegistry): void {
  registry.register(UPDATES_SCOPE, updateSettingsSchema, UPDATE_SETTINGS_DEFAULTS, {
    fields: {
      auto: { labelVi: "Tự cập nhật mỗi ngày", labelEn: "Update automatically every day", edit: "page" },
      autoAt: { labelVi: "Giờ tự cập nhật (giờ Việt Nam)", labelEn: "Time of the automatic update (Vietnam time)", edit: "page" },
    },
  });
}
