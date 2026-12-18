import { z } from "zod";
import type { SettingsRegistry } from "../settings/settings.js";

export const commandSettingsSchema = z.object({
  /** How long an approval stays open before the command may be asked again. */
  approvalHours: z.number().min(0.1),
});
export type CommandSettings = z.infer<typeof commandSettingsSchema>;
export const COMMAND_SETTINGS_DEFAULTS: CommandSettings = { approvalHours: 24 };

export function registerCommandSettings(registry: SettingsRegistry): void {
  registry.register("commands", commandSettingsSchema, COMMAND_SETTINGS_DEFAULTS, {
    fields: { approvalHours: { labelVi: "Một yêu cầu duyệt còn hiệu lực trong (giờ)", edit: "page" } },
  });
}
