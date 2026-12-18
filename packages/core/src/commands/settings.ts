import { z } from "zod";
import type { SettingsRegistry } from "../settings/settings.js";

export const commandSettingsSchema = z
  .object({
    /** How long an approval stays open before the command may be asked again. */
    approvalHours: z.number().min(0.1),
    /** A typed command at least this similar to a trigger phrase counts as that command (0.7 to 1, like any intent). */
    fuzzyConfident: z.number().min(0.7).max(1),
    /** Below `fuzzyConfident` but at least this similar: the bot asks "did you mean…?" instead (0 to 1). */
    fuzzySuggest: z.number().min(0).max(1),
    /** How long a "did you mean…?" waits for its "yes". */
    suggestionMinutes: z.number().min(1),
  })
  .refine((s) => s.fuzzySuggest <= s.fuzzyConfident, { message: "fuzzySuggest must not be above fuzzyConfident", path: ["fuzzySuggest"] });
export type CommandSettings = z.infer<typeof commandSettingsSchema>;
export const COMMAND_SETTINGS_DEFAULTS: CommandSettings = { approvalHours: 24, fuzzyConfident: 0.8, fuzzySuggest: 0.6, suggestionMinutes: 10 };

export function registerCommandSettings(registry: SettingsRegistry): void {
  registry.register("commands", commandSettingsSchema, COMMAND_SETTINGS_DEFAULTS, {
    fields: {
      approvalHours: { labelVi: "Một yêu cầu duyệt còn hiệu lực trong (giờ)", labelEn: "An approval request stays open for (hours)", edit: "page" },
      fuzzyConfident: { labelVi: "Lệnh gõ sai giống lệnh thật từ mức này thì làm luôn (0 đến 1)", labelEn: "A mistyped command this similar to a real one runs at once (0 to 1)", edit: "readonly" },
      fuzzySuggest: { labelVi: "Giống từ mức này thì bot hỏi lại “Ý cô là…?” (0 đến 1)", labelEn: "This similar or more: the bot asks “Did you mean…?” (0 to 1)", edit: "readonly" },
      suggestionMinutes: { labelVi: "Câu hỏi “Ý cô là…?” chờ trả lời trong (phút)", labelEn: "A “Did you mean…?” waits for the answer for (minutes)", edit: "readonly" },
    },
  });
}
