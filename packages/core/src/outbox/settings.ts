import { z } from "zod";
import type { Db } from "../db/database.js";
import { SettingsRegistry, zTime, type FieldMeta } from "../settings/settings.js";

export const outboxSettingsSchema = z.object({
  globalPerMinute: z.number().int().min(1).max(60),
  globalPerDay: z.number().int().min(1).max(5000),
  threadSpacingSeconds: z.number().min(1).max(60),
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
  /**
   * Set by the control room's "dừng gửi" / "stop sending" and cleared by an approved "tiếp tục gửi": while true, nothing is
   * sent except to the pinned control group and direct messages to staff. Not shown on the page (a command changes it).
   */
  paused: z.boolean(),
  /** The classes whose groups get what the features send ("bắt đầu với lớp B1.9 trước"); empty: every class. Messages to the others stay drafts. */
  classes: z.array(z.string().min(1)),
})
  .refine((s) => s.jitterMinSeconds <= s.jitterMaxSeconds, { message: "jitter min must not be above max", path: ["jitterMinSeconds"] })
  .refine((s) => s.broadcastGapMinSeconds <= s.broadcastGapMaxSeconds, { message: "broadcast gap min must not be above max", path: ["broadcastGapMinSeconds"] })
  .refine((s) => s.quietStart !== s.quietEnd, { message: "quiet hours must start and end at different times", path: ["quietEnd"] });

/**
 * The wait before a reply to someone who is talking to the account, and the gap between two such replies in one thread
 * (staff, control and test groups, direct messages to staff): the per-thread limits never hold a conversation there.
 */
export const REPLY_GAP_MS = 1_000;

export type OutboxSettings = z.infer<typeof outboxSettingsSchema>;

export const OUTBOX_SETTINGS_DEFAULTS: OutboxSettings = {
  globalPerMinute: 40,
  globalPerDay: 3000,
  threadSpacingSeconds: 2,
  threadPer10Minutes: 40,
  quietStart: "23:30",
  quietEnd: "06:00",
  quietExemptMinutes: 10,
  jitterMinSeconds: 1,
  jitterMaxSeconds: 3,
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
  paused: false,
  classes: [],
};

/** Rate limits and quiet hours need a typed confirmation on the admin page; the rest is Tri's. */
export const OUTBOX_FIELDS: Record<string, FieldMeta> = {
  globalPerMinute: { labelVi: "Số tin tối đa mỗi phút (tất cả nhóm)", labelEn: "Most messages per minute (all groups)", edit: "confirm" },
  globalPerDay: { labelVi: "Số tin tối đa mỗi ngày (tất cả nhóm)", labelEn: "Most messages per day (all groups)", edit: "confirm" },
  threadSpacingSeconds: { labelVi: "Số giây tối thiểu giữa hai tin trong một nhóm", labelEn: "Fewest seconds between two messages in one group", edit: "confirm" },
  threadPer10Minutes: { labelVi: "Số tin tối đa vào một nhóm trong 10 phút", labelEn: "Most messages to one group in 10 minutes", edit: "confirm" },
  quietStart: { labelVi: "Giờ bắt đầu im lặng (không gửi cho phụ huynh, học viên)", labelEn: "Quiet hours start (nothing to parents or students)", edit: "confirm" },
  quietEnd: { labelVi: "Giờ hết im lặng", labelEn: "Quiet hours end", edit: "confirm" },
  jitterMinSeconds: { labelVi: "Chờ ngẫu nhiên trước mỗi tin, ít nhất (giây)", labelEn: "Random wait before each message, at least (seconds)", edit: "confirm" },
  jitterMaxSeconds: { labelVi: "Chờ ngẫu nhiên trước mỗi tin, nhiều nhất (giây)", labelEn: "Random wait before each message, at most (seconds)", edit: "confirm" },
  broadcastGapMinSeconds: { labelVi: "Khoảng cách giữa các nhóm khi gửi hàng loạt, ít nhất (giây)", labelEn: "Gap between groups in a broadcast, at least (seconds)", edit: "confirm" },
  broadcastGapMaxSeconds: { labelVi: "Khoảng cách giữa các nhóm khi gửi hàng loạt, nhiều nhất (giây)", labelEn: "Gap between groups in a broadcast, at most (seconds)", edit: "confirm" },
  broadcastConfirmAboveGroups: { labelVi: "Gửi tới nhiều hơn số nhóm này thì cần ban quản lý duyệt", labelEn: "A broadcast to more groups than this needs the management to approve", edit: "readonly" },
  retryMinutes: { labelVi: "Thử gửi lại sau (phút)", labelEn: "Retry sending after (minutes)", edit: "readonly" },
  classes: { labelVi: "Chỉ nhắn các lớp này (trống: mọi lớp)", labelEn: "Only these classes get messages (empty: every class)", edit: "readonly" },
  staffRoles: { labelVi: "Vai trò được tính là nhân viên", labelEn: "Roles that count as staff", edit: "readonly" },
};

export function registerOutboxSettings(registry: SettingsRegistry): void {
  registry.register("outbox", outboxSettingsSchema, OUTBOX_SETTINGS_DEFAULTS, { fields: OUTBOX_FIELDS });
}

/** The tighter limits of the first design (6 a minute, 20 s apart...). Tests use them so limit behaviour stays small and readable. */
export const SMALL_OUTBOX_LIMITS: Partial<OutboxSettings> = {
  globalPerMinute: 6, globalPerDay: 400, threadSpacingSeconds: 20, threadPer10Minutes: 3,
  jitterMinSeconds: 2, jitterMaxSeconds: 8, reactionsPerMinute: 30, reactionsPerDay: 1500, returnsPerDay: 350,
  // The first design's quiet hours: tests about quiet-hour behaviour are written around them.
  quietStart: "21:30", quietEnd: "07:00",
};

/** Who and why `applyOutboxLimits` records on its overrides; `dropTestLimitOverrides` removes exactly these rows. */
const TEST_LIMITS_BY = "test";
const TEST_LIMITS_REASON = "test limits";

/** Stores `limits` as outbox overrides. For tests on their own database only: never call it on a machine's database. */
export function applyOutboxLimits(registry: SettingsRegistry, limits: Partial<OutboxSettings>): void {
  for (const [k, v] of Object.entries(limits)) registry.setOverride("outbox", k, v, TEST_LIMITS_BY, TEST_LIMITS_REASON);
}

/**
 * Removes the outbox overrides that `applyOutboxLimits` left on a real database. Until this fix, self-test and migrate
 * stored the small test limits on the machine's database, so the bot ran at 6 messages a minute. A value a person set
 * afterwards carries their name, not "test", and stays. A data repair rather than a migration: migrations may not
 * DELETE. Safe to run on every start. Returns how many rows it removed.
 */
export function dropTestLimitOverrides(db: Db): number {
  return Number(
    db.prepare("DELETE FROM settings_override WHERE scope = 'outbox' AND set_by = ? AND reason = ?").run(TEST_LIMITS_BY, TEST_LIMITS_REASON).changes,
  );
}
