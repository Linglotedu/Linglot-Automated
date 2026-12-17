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
export const PIPELINE_SETTINGS_DEFAULTS: PipelineSettings = { replyKinds: ["control", "test", "dm"], names: ["linglot", "bot"], stageTimeoutMs: 30_000 };

export const archiveSettingsSchema = z.object({
  /** Store the text of family threads (main, private, one-to-one, unknown groups, DMs from non-staff). Off until the consent notice has gone out. */
  familyText: z.boolean(),
});
export type ArchiveSettings = z.infer<typeof archiveSettingsSchema>;
export const ARCHIVE_SETTINGS_DEFAULTS: ArchiveSettings = { familyText: false };

export function registerPipelineSettings(registry: SettingsRegistry): void {
  registry.register("pipeline", pipelineSettingsSchema, PIPELINE_SETTINGS_DEFAULTS);
  registry.register("archive", archiveSettingsSchema, ARCHIVE_SETTINGS_DEFAULTS);
}
