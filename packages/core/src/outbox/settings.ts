import { z } from "zod";
import { SettingsRegistry, zTime } from "../settings/settings.js";

export const outboxSettingsSchema = z.object({
  globalPerMinute: z.number().int().min(1),
  globalPerDay: z.number().int().min(1),
  threadSpacingSeconds: z.number().min(0),
  threadPer10Minutes: z.number().int().min(1),
  quietStart: zTime,
  quietEnd: zTime,
  quietExemptMinutes: z.number().min(0),
  jitterMinSeconds: z.number().min(0),
  jitterMaxSeconds: z.number().min(0),
  broadcastGapMinSeconds: z.number().min(0),
  broadcastGapMaxSeconds: z.number().min(0),
  broadcastConfirmAboveGroups: z.number().int().min(0),
  splitAtCharacters: z.number().int().min(100),
  reactionsPerMinute: z.number().int().min(1),
  reactionsPerDay: z.number().int().min(1),
  returnsPerDay: z.number().int().min(1),
  retryMinutes: z.array(z.number().min(0)),
  /** Roles that make a direct-message recipient "staff"; anyone else (parents, students) is family. */
  staffRoles: z.array(z.string().min(1)),
  /** After 3 failed send attempts in a row the dispatcher stops sending for this long. */
  failurePauseSeconds: z.number().min(0),
});

export type OutboxSettings = z.infer<typeof outboxSettingsSchema>;

export const OUTBOX_SETTINGS_DEFAULTS: OutboxSettings = {
  globalPerMinute: 20,
  globalPerDay: 1500,
  threadSpacingSeconds: 5,
  threadPer10Minutes: 10,
  quietStart: "21:30",
  quietEnd: "07:00",
  quietExemptMinutes: 10,
  jitterMinSeconds: 1,
  jitterMaxSeconds: 4,
  broadcastGapMinSeconds: 15,
  broadcastGapMaxSeconds: 40,
  broadcastConfirmAboveGroups: 5,
  splitAtCharacters: 1800,
  reactionsPerMinute: 60,
  reactionsPerDay: 3000,
  returnsPerDay: 600,
  retryMinutes: [1, 5, 15],
  staffRoles: ["admin", "bql", "staff", "gv", "ta", "chuyen_mon"],
  failurePauseSeconds: 120,
};

export function registerOutboxSettings(registry: SettingsRegistry): void {
  registry.register("outbox", outboxSettingsSchema, OUTBOX_SETTINGS_DEFAULTS);
}

/** The tighter limits of the first design (6 a minute, 20 s apart...). Tests use them so limit behaviour stays small and readable. */
export const SMALL_OUTBOX_LIMITS: Partial<OutboxSettings> = {
  globalPerMinute: 6, globalPerDay: 400, threadSpacingSeconds: 20, threadPer10Minutes: 3,
  jitterMinSeconds: 2, jitterMaxSeconds: 8, reactionsPerMinute: 30, reactionsPerDay: 1500, returnsPerDay: 350,
};

export function applyOutboxLimits(registry: SettingsRegistry, limits: Partial<OutboxSettings>): void {
  for (const [k, v] of Object.entries(limits)) registry.setOverride("outbox", k, v, "test", "test limits");
}
