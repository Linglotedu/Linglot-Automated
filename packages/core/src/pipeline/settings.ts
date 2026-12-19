import { z } from "zod";
import type { SettingsRegistry } from "../settings/settings.js";

export const pipelineSettingsSchema = z.object({
  /** Thread classes the bot may answer in. Phase 0 answers only the control and test groups and direct messages from staff. */
  replyKinds: z.array(z.enum(["control", "test", "dm", "staff", "main", "private", "one_to_one", "unknown"])),
  /** Names a message may start with to address the bot. */
  names: z.array(z.string().min(1)),
  /** A queued stage (archive, bookkeeping, asks, observers) that takes longer than this is abandoned so later events still flow. */
  stageTimeoutMs: z.number().int().min(1),
});
export type PipelineSettings = z.infer<typeof pipelineSettingsSchema>;
export const PIPELINE_SETTINGS_DEFAULTS: PipelineSettings = { replyKinds: ["control", "test", "dm"], names: ["vinh", "linglot"], stageTimeoutMs: 30_000 };

export const archiveSettingsSchema = z.object({
  /** Store the text of family threads (main, private, one-to-one, unknown groups, DMs from non-staff). Off until the consent notice has gone out. */
  familyText: z.boolean(),
});
export type ArchiveSettings = z.infer<typeof archiveSettingsSchema>;
export const ARCHIVE_SETTINGS_DEFAULTS: ArchiveSettings = { familyText: false };

export function registerPipelineSettings(registry: SettingsRegistry): void {
  registry.register("pipeline", pipelineSettingsSchema, PIPELINE_SETTINGS_DEFAULTS, {
    fields: {
      replyKinds: { labelVi: "Loại nhóm bot được trả lời", labelEn: "Kinds of group the bot answers in", edit: "readonly" },
      names: { labelVi: "Tên gọi tài khoản (một tin có tên này thì được xem là có thể gọi tài khoản)", labelEn: "Names the account answers to (a message containing one may be meant for it)", edit: "readonly" },
      stageTimeoutMs: { labelVi: "Thời gian tối đa cho mỗi bước xử lý tin (mili giây)", labelEn: "Longest time for each step of handling a message (milliseconds)", edit: "readonly" },
    },
  });
  // Text of family threads is stored only after the consent notice (M4): Tri switches it, never a click.
  registry.register("archive", archiveSettingsSchema, ARCHIVE_SETTINGS_DEFAULTS, {
    fields: { familyText: { labelVi: "Lưu nội dung tin nhắn của phụ huynh và học viên (sau khi đã báo và được đồng ý)", labelEn: "Store the text of parents' and students' messages (after the notice and their consent)", edit: "readonly" } },
  });
}
