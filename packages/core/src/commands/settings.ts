import { z } from "zod";
import type { SettingsRegistry } from "../settings/settings.js";

const commandSettingsSchema = z
  .object({
    /** How long an approval stays open before the command may be asked again. */
    approvalHours: z.number().min(0.1),
    /** How long a question of his waits for its "yes". */
    suggestionMinutes: z.number().min(1),
    /** Messages for the account are answered by the AI conversation. */
    naturalLanguage: z.boolean(),
    /** How long one AI call of a conversation may take (a photo needs most of it); it is tried twice, then he says the AI is down. */
    naturalTimeoutMs: z.number().int().min(1000).max(120_000),
  });
export type CommandSettings = z.infer<typeof commandSettingsSchema>;
const COMMAND_SETTINGS_DEFAULTS: CommandSettings = {
  approvalHours: 24, suggestionMinutes: 10,
  naturalLanguage: true, naturalTimeoutMs: 90_000,
};

export function registerCommandSettings(registry: SettingsRegistry): void {
  registry.register("commands", commandSettingsSchema, COMMAND_SETTINGS_DEFAULTS, {
    fields: {
      approvalHours: { labelVi: "Một yêu cầu duyệt còn hiệu lực trong (giờ)", labelEn: "An approval request stays open for (hours)", edit: "page" },
      suggestionMinutes: { labelVi: "Câu Vinh hỏi lại chờ trả lời trong (phút)", labelEn: "A question of his waits for the answer for (minutes)", edit: "readonly" },
      naturalLanguage: { labelVi: "Vinh trò chuyện và hiểu yêu cầu viết tự nhiên (dùng AI)", labelEn: "Vinh talks and understands requests in plain words (uses AI)", edit: "page" },
      naturalTimeoutMs: { labelVi: "Chờ AI tối đa (mili giây)", labelEn: "Longest wait for the AI (milliseconds)", edit: "readonly" },
    },
  });
}
