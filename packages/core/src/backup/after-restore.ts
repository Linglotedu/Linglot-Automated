import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AlertInput } from "../alerts/alerts.js";
import type { Db } from "../db/database.js";

/** Written by a restore; the next bot start settles the restored database (see `settleAfterRestore`) and removes it. */
export const RESTORED_FILE = "RESTORED.json";

export type RestoredMarker = { restoredAt: string; backupCreatedAt?: string };

export function writeRestoredMarker(dataDir: string, m: RestoredMarker): void {
  writeFileSync(join(dataDir, RESTORED_FILE), JSON.stringify(m));
}

export type AfterRestoreCounts = { messages: number; broadcasts: number; jobs: number; timers: number; held: number };

/**
 * A restored database is older than what really happened: messages it holds as queued or sending may already have
 * gone out, its jobs may look past due and its timers may already have fired. Prefer loss over a duplicate: in one
 * transaction, every unsent message is skipped, running broadcasts are cancelled, every job is moved to its next
 * occurrence (no catch-up) and past-due timers are dropped. Call before the scheduler, dispatcher and broadcasts start.
 * Then `features(now)` lets the features drop their own pending work that was due (held broadcasts) and says how much.
 * Returns undefined when no restore happened (no marker), otherwise the counts and the alert that tells the owner.
 */
export function settleAfterRestore(db: Db, dataDir: string, now: Date, features: (now: Date) => number = () => 0): { counts: AfterRestoreCounts; alert: AlertInput } | undefined {
  const file = join(dataDir, RESTORED_FILE);
  if (!existsSync(file)) return undefined;
  let marker: Partial<RestoredMarker> = {};
  try {
    marker = JSON.parse(readFileSync(file, "utf8")) as Partial<RestoredMarker>;
  } catch {
    // An unreadable marker still means a restore happened.
  }
  const iso = now.toISOString();
  const core = db.transaction(() => {
    const messages = db.prepare("UPDATE outbox SET state = 'skipped', reason = 'restored from backup', updated_at = ? WHERE state IN ('queued', 'sending')").run(iso).changes;
    const broadcasts = db.prepare("UPDATE broadcasts SET state = 'cancelled', cancelled_by = 'restore', cancelled_at = ? WHERE state IN ('running', 'pending_confirmation')").run(iso).changes;
    // With no stored due time the scheduler computes the next one after now; without running_for nothing resumes.
    const jobs = db.prepare("UPDATE jobs SET next_run_at = NULL, running_for = NULL WHERE (next_run_at IS NOT NULL AND next_run_at <= ?) OR running_for IS NOT NULL").run(iso).changes;
    const timers = db.prepare("DELETE FROM timers WHERE at <= ?").run(iso).changes;
    return { messages, broadcasts, jobs, timers };
  })();
  const counts: AfterRestoreCounts = { ...core, held: features(now) };
  rmSync(file, { force: true });
  const from = marker.backupCreatedAt ? ` (${marker.backupCreatedAt.slice(0, 16).replace("T", " ")} UTC)` : "";
  return {
    counts,
    alert: {
      level: "warn",
      key: `restore.settled:${marker.restoredAt ?? iso}`,
      titleVi: "Đã khôi phục từ bản sao lưu",
      detailVi: `Bot chạy trên dữ liệu đã khôi phục${from}. Để không gửi trùng: ${counts.messages} tin chưa gửi đã bị bỏ, ${counts.broadcasts} đợt gửi hàng loạt đã dừng, ${counts.jobs} việc đến hạn không chạy bù, ${counts.timers} hẹn giờ đã qua bị bỏ, ${counts.held} tin hẹn giờ đã tới giờ bị bỏ. Gửi lại bằng tay nếu cần.`,
      titleEn: "Restored from a backup",
      detailEn: `The bot runs on the restored data${from}. To send nothing twice: ${counts.messages} unsent messages were dropped, ${counts.broadcasts} broadcasts were stopped, ${counts.jobs} past-due jobs will not catch up, ${counts.timers} past timers were dropped, ${counts.held} held messages that were due were dropped. Send again by hand if needed.`,
    },
  };
}
