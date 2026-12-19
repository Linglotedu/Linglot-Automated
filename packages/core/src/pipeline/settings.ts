import { z } from "zod";
import type { SettingsRegistry } from "../settings/settings.js";

export const pipelineSettingsSchema = z.object({
  /** Thread classes the bot may answer in. Phase 0 answers only the control and test groups and direct messages from staff. */
  replyKinds: z.array(z.enum(["control", "test", "dm", "staff", "main", "private", "one_to_one", "unknown"])),
  /** Names a message may start with to address the bot. */
  names: z.array(z.string().min(1)),
  /** A queued stage (archive, bookkeeping, asks, observers) that takes longer than this is abandoned so later events still flow. */
  stageTimeoutMs: z.number().int().min(1),
  /**
   * The go-live switch for families: on, the account also answers in class main groups, family private groups and 1-1
   * groups (added to `replyKinds`), so family tools, queued answers and the holding line reach them. Off by default.
   */
  familyReplies: z.boolean(),
});
export type PipelineSettings = z.infer<typeof pipelineSettingsSchema>;
export const PIPELINE_SETTINGS_DEFAULTS: PipelineSettings = { replyKinds: ["control", "test", "dm"], names: ["linglot"], stageTimeoutMs: 30_000, familyReplies: false };

/** The thread classes where the account answers family members once the family switch is on. */
export const FAMILY_REPLY_KINDS = ["main", "private", "one_to_one"] as const;

/** Where the account may speak: `replyKinds`, plus the family places while `familyReplies` is on. */
export function replyKindsOf(s: PipelineSettings): PipelineSettings["replyKinds"] {
  return s.familyReplies ? [...new Set([...s.replyKinds, ...FAMILY_REPLY_KINDS])] : s.replyKinds;
}

/** Answers to families (setting scope `qa`); may differ per class. */
export const qaSettingsSchema = z.object({
  /** An untagged question in a family's private or 1-1 group is answered after this many minutes, unless staff wrote there first. */
  pgAnswerAfterMinutes: z.number().int().min(0).max(240),
  /** One fixed line in a private or 1-1 group for fees, policy, or heat right after the account spoke there; main groups stay silent. */
  holdingLine: z.boolean(),
  /** Small-talk replies per group per day in a family group (casual chat's daily cap there, instead of `chat.dailyPerThread`). */
  chatPerDay: z.number().int().min(0).max(50),
});
export type QaSettings = z.infer<typeof qaSettingsSchema>;
export const QA_SETTINGS_DEFAULTS: QaSettings = { pgAnswerAfterMinutes: 10, holdingLine: true, chatPerDay: 3 };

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
      familyReplies: {
        labelVi: "Cho Vinh trả lời phụ huynh và học viên trong nhóm chính, nhóm riêng và nhóm 1-1 (bật khi sẵn sàng)",
        labelEn: "Let Vinh answer parents and students in main, private and 1-1 groups (switch on when ready)",
        edit: "confirm",
      },
    },
  });
  registry.register("qa", qaSettingsSchema, QA_SETTINGS_DEFAULTS, {
    fields: {
      pgAnswerAfterMinutes: { labelVi: "Câu hỏi không gắn thẻ trong nhóm riêng: Vinh trả lời sau (phút), nếu chưa có nhân viên trả lời", labelEn: "Untagged questions in a private group: Vinh answers after (minutes), unless staff answered first", edit: "page" },
      holdingLine: { labelVi: "Nói một câu chờ khi tin về học phí, quy định hoặc lời lẽ nặng cần người trả lời (nhóm riêng, nhóm 1-1)", labelEn: "Say one holding line when a message about fees, policy or heated words needs a person (private and 1-1 groups)", edit: "page" },
      chatPerDay: { labelVi: "Số câu trò chuyện xã giao tối đa mỗi ngày trong một nhóm phụ huynh, học viên", labelEn: "Most small-talk replies per day in one family group", edit: "page" },
    },
  });
  // Text of family threads is stored only after the consent notice (M4): Tri switches it, never a click.
  registry.register("archive", archiveSettingsSchema, ARCHIVE_SETTINGS_DEFAULTS, {
    fields: { familyText: { labelVi: "Lưu nội dung tin nhắn của phụ huynh và học viên (sau khi đã báo và được đồng ý)", labelEn: "Store the text of parents' and students' messages (after the notice and their consent)", edit: "readonly" } },
  });
}
