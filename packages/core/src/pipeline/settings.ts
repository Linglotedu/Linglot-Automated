import { z } from "zod";
import type { Directory } from "../directory/directory.js";
import type { SettingsRegistry } from "../settings/settings.js";
import type { ThreadClass } from "./relevance.js";

const pipelineSettingsSchema = z.object({
  /** Thread classes the bot may answer in. */
  replyKinds: z.array(z.enum(["control", "test", "dm", "staff", "teachers", "main", "private", "one_to_one", "unknown"])),
  /** Names a message may start with to address the bot. */
  names: z.array(z.string().min(1)),
  /** A queued stage (archive, bookkeeping, asks, observers) that takes longer than this is abandoned so later events still flow. */
  stageTimeoutMs: z.number().int().min(1),
  /** Wait this long (ms) before calling the AI so consecutive Zalo messages from the same person merge into one turn. */
  burstWaitMs: z.number().int().min(0).max(15_000),
});
export type PipelineSettings = z.infer<typeof pipelineSettingsSchema>;
export const PIPELINE_SETTINGS_DEFAULTS: PipelineSettings = { replyKinds: ["control", "test", "dm", "teachers"], names: ["linglot"], stageTimeoutMs: 30_000, burstWaitMs: 2500 };

/** The thread classes of one family: the account answers there unless a person switched the family off (`Directory.voiceOn`). */
export const FAMILY_REPLY_KINDS = ["private", "one_to_one"] as const;

/**
 * May the account answer in this thread? The control, test and teacher groups and direct messages by `replyKinds`; a family's
 * own group once the group is confirmed and unless it was switched off. Never in a class's main group or the centre-wide staff group, whatever the setting
 * says: the first is posted to, not talked in, and the second is read.
 */
export function mayAnswerIn(cls: ThreadClass, threadId: string, s: Pick<PipelineSettings, "replyKinds">, directory: Partial<Pick<Directory, "voiceOn">>): boolean {
  if (cls === "main" || cls === "staff") return false;
  if ((FAMILY_REPLY_KINDS as readonly string[]).includes(cls)) return directory.voiceOn?.(threadId) === true;
  return s.replyKinds.includes(cls);
}

/** Answers to families (setting scope `qa`); may differ per class. */
const qaSettingsSchema = z.object({
  /** Whether he answers what families write in their own groups. Off, as the centre wants it: there he only sends and likes, what they report is recorded and passed on, and the teachers answer. */
  answers: z.boolean(),
  /** An untagged question in a family's private or 1-1 group is answered after this many minutes, unless staff wrote there first. */
  pgAnswerAfterMinutes: z.number().int().min(0).max(240),
  /** One fixed line in a private or 1-1 group for fees, policy, or heat right after the account spoke there; main groups stay silent. */
  holdingLine: z.boolean(),
});
export type QaSettings = z.infer<typeof qaSettingsSchema>;
const QA_SETTINGS_DEFAULTS: QaSettings = { answers: false, pgAnswerAfterMinutes: 5, holdingLine: true };

const archiveSettingsSchema = z.object({
  /** Store the text of family threads (main, private, one-to-one, unknown groups, DMs from non-staff). Off until the consent notice has gone out. */
  familyText: z.boolean(),
});
export type ArchiveSettings = z.infer<typeof archiveSettingsSchema>;
const ARCHIVE_SETTINGS_DEFAULTS: ArchiveSettings = { familyText: false };

export function registerPipelineSettings(registry: SettingsRegistry): void {
  registry.register("pipeline", pipelineSettingsSchema, PIPELINE_SETTINGS_DEFAULTS, {
    fields: {
      replyKinds: { labelVi: "Loại nhóm bot được trả lời", labelEn: "Kinds of group the bot answers in", edit: "readonly" },
      names: { labelVi: "Tên gọi tài khoản (một tin có tên này thì được xem là có thể gọi tài khoản)", labelEn: "Names the account answers to (a message containing one may be meant for it)", edit: "readonly" },
      stageTimeoutMs: { labelVi: "Thời gian tối đa cho mỗi bước xử lý tin (mili giây)", labelEn: "Longest time for each step of handling a message (milliseconds)", edit: "readonly" },
      burstWaitMs: { labelVi: "Chờ gộp tin nhắn liên tiếp từ cùng một người trước khi gọi AI (mili giây)", labelEn: "Wait to merge rapid messages from the same sender before calling AI (ms)", edit: "readonly" },
    },
  });
  registry.register("qa", qaSettingsSchema, QA_SETTINGS_DEFAULTS, {
    fields: {
      answers: { labelVi: "Vinh trả lời tin nhắn trong nhóm riêng (tắt: chỉ gửi và thả like, thầy cô trả lời)", labelEn: "Vinh answers what families write in their own groups (off: he only sends and likes, the teachers answer)", edit: "page" },
      pgAnswerAfterMinutes: { labelVi: "Câu hỏi không gắn thẻ trong nhóm riêng: Vinh trả lời sau (phút), nếu chưa có nhân viên trả lời", labelEn: "Untagged questions in a private group: Vinh answers after (minutes), unless staff answered first", edit: "page" },
      holdingLine: { labelVi: "Nói một câu đã chuyển lời khi tin về học phí, quy định hoặc lời lẽ nặng cần người trả lời (nhóm riêng, nhóm 1-1)", labelEn: "Say it was passed on when a message about fees, policy or heated words needs a person (private and 1-1 groups)", edit: "page" },
    },
  });
  // Text of family threads is stored only after the consent notice: Tri switches it, never a click.
  registry.register("archive", archiveSettingsSchema, ARCHIVE_SETTINGS_DEFAULTS, {
    fields: { familyText: { labelVi: "Lưu nội dung tin nhắn của phụ huynh và học viên (sau khi đã báo và được đồng ý)", labelEn: "Store the text of parents' and students' messages (after the notice and their consent)", edit: "readonly" } },
  });
}
