import { readdir, rm, stat, statfs } from "node:fs/promises";
import { join, sep } from "node:path";
import { KEPT_MEDIA, MEDIA_KEEP_DAYS } from "../media/store.js";
import { z } from "zod";
import type { AlertInput } from "../alerts/alerts.js";
import { registerAlertSettings } from "../alerts/alerts.js";
import type { Archive } from "../archive/archive.js";
import { createNightlyBackup } from "../backup/nightly.js";
import { registerCommandSettings } from "../commands/settings.js";
import { integrityCheck, type Db } from "../db/database.js";
import { registerLanguageSettings } from "../i18n/lang.js";
import { registerPersonaSettings } from "../i18n/persona.js";
import type { FeatureDef, JobDef, Kept, PackDef, PlatformLog } from "../features/feature.js";
import { purgeDrafts } from "../outbox/drafts.js";
import { registerOutboxSettings } from "../outbox/settings.js";
import { registerPipelineSettings } from "../pipeline/settings.js";
import { registerConversationSettings } from "../conversation/settings.js";
import type { SettingsRegistry } from "../settings/settings.js";
import { OldMessages } from "../archive/old-messages.js";
import type { Channel } from "../channel/channel.js";
import type { Clock } from "../time/clock.js";
import { describeDriftEn, describeDriftVi, measureClockDrift, MAX_CLOCK_DRIFT_MS } from "./clock-drift.js";

export const CORE_MAINTENANCE_ID = "core-maintenance";
const DAY_MS = 86_400_000;
const GB = 1024 ** 3;
/** Less room than this on the disk is worth a word: a full disk stops the database, and the bot with it. */
const LOW_DISK_BYTES = 3 * GB;

const maintenanceSettingsSchema = z.object({
  /** Message archive retention. */
  archiveDays: z.number().int().min(1),
  /** Retention of the log files and of the record of turns (`intent_log`). */
  logDays: z.number().int().min(1),
  /** Clock drift beyond this holds family sends and raises a warning. */
  maxClockDriftMinutes: z.number().positive(),
  /** Keep a temporary copy of the groups' older messages (see `OldMessages`). */
  readOldMessages: z.boolean(),
});
export type MaintenanceSettings = z.infer<typeof maintenanceSettingsSchema>;
const MAINTENANCE_DEFAULTS: MaintenanceSettings = { archiveDays: 365, logDays: 90, maxClockDriftMinutes: MAX_CLOCK_DRIFT_MS / 60_000, readOldMessages: false };

/** The settings scopes the core itself owns (features register theirs when they load). */
export function registerCoreSettings(settings: SettingsRegistry): void {
  registerOutboxSettings(settings);
  registerPipelineSettings(settings);
  registerCommandSettings(settings);
  registerAlertSettings(settings);
  registerLanguageSettings(settings);
  registerPersonaSettings(settings);
  registerConversationSettings(settings);
}

type MaintenanceDeps = {
  dataDir: string;
  db: Db;
  clock: Clock;
  log: PlatformLog;
  alerts: { raise(a: AlertInput): void };
  archive: Pick<Archive, "purgeOlderThan">;
  channel: Pick<Channel, "status" | "oldMessages">;
  groups: () => { zaloId: string }[];
  /** The current maintenance settings (for checks that run outside a job). */
  settings: () => MaintenanceSettings;
  /** Read for every backup run. */
  backupCopyDir: () => string | undefined;
  getSecret: (name: string) => Promise<string | undefined>;
  /** What the pack keeps elsewhere (`PackDef.keeps`). */
  kept?: () => readonly Kept[];
  /** True when at least one AI key is stored. */
  hasAiKey: () => Promise<boolean>;
  /** The AI gateway's health check; absent when the bot runs with an injected client. */
  aiProbe?: () => Promise<{ ok: boolean; detail: string }>;
  fetchImpl: typeof fetch;
  /** The dispatcher's clock-sanity hold (`null` releases it). */
  holdFamily: (reason: string | null, reasonEn?: string) => void;
  /** Room left where the data is (default: asks the disk; tests say it). */
  freeBytes?: () => Promise<number>;
  version?: string;
  hostName?: string;
};

/** Deletes files under `dir` (recursively) last modified more than `days` days ago. Returns how many. */
export async function purgeFilesOlderThan(dir: string, days: number, clock: Pick<Clock, "now">, match: (name: string, path: string) => boolean = () => true): Promise<number> {
  let entries;
  try {
    entries = await readdir(dir, { recursive: true, withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw err;
  }
  const cutoff = clock.now().getTime() - days * DAY_MS;
  let removed = 0;
  for (const e of entries) {
    const file = join(e.parentPath, e.name);
    if (!e.isFile() || !match(e.name, file)) continue;
    const st = await stat(file).catch(() => undefined);
    if (st && st.mtimeMs < cutoff) {
      await rm(file, { force: true });
      removed++;
    }
  }
  return removed;
}

const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * The core's own maintenance, run as a feature so its jobs use the scheduler (catch-up, pause after failures):
 * nightly backup, retention purges, a daily integrity check, a daily AI probe and an hourly clock check that
 * drives the dispatcher's hold of family sends. Without `deps` (self-test, migrate) it has no jobs: only its
 * settings scope is registered.
 */
export function createCoreMaintenance(deps?: MaintenanceDeps): { feature: FeatureDef; checkClock(): Promise<void> } {
  async function checkClock(): Promise<void> {
    if (!deps) return;
    const r = await measureClockDrift({ fetchImpl: deps.fetchImpl, clock: deps.clock });
    if (!r.ok) {
      deps.log.warn({ err: r.error }, "clock check could not reach the time server");
      return;
    }
    const max = deps.settings().maxClockDriftMinutes * 60_000;
    if (Math.abs(r.driftMs) > max) {
      deps.holdFamily(`đồng hồ máy ${describeDriftVi(r.driftMs)}`, `the computer's clock is ${describeDriftEn(r.driftMs)}`);
      deps.alerts.raise({
        level: "warn",
        key: "clock.drift",
        titleVi: "Đồng hồ máy tính bị lệch",
        detailVi: `Đồng hồ máy ${describeDriftVi(r.driftMs)} so với giờ chuẩn. Bot tạm giữ tin gửi phụ huynh và học sinh cho tới khi giờ đúng lại. Hãy chỉnh giờ Windows (Cài đặt → Thời gian → Đồng bộ ngay).`,
        titleEn: "The computer's clock is wrong",
        detailEn: `The computer's clock is ${describeDriftEn(r.driftMs)}. The bot holds messages to parents and students until the time is right again. Fix the Windows time (Settings → Time → Sync now).`,
      });
    } else {
      deps.holdFamily(null);
    }
  }

  const jobs: JobDef[] = [];
  if (deps) {
    const d = deps;
    const oldMessages = new OldMessages(d);
    // One warning per outage: an hourly check that keeps failing would otherwise alert every hour (the alerts' own
    // dedupe window is exactly one hour). A check that passes ends the outage. A restart forgets it, so says it once more.
    let aiDown = false;
    jobs.push(
      createNightlyBackup({
        dataDir: d.dataDir, db: d.db, clock: d.clock, log: d.log, alerts: d.alerts, backupCopyDir: d.backupCopyDir, getSecret: d.getSecret, ...(d.kept && { kept: d.kept }),
        ...(d.version !== undefined && { version: d.version }), ...(d.hostName !== undefined && { host: d.hostName }),
      }).job,
      {
        id: "old-messages",
        schedule: () => ({ cron: "*/20 * * * *" }),
        catchUpMinutes: 0,
        run: (ctx) => oldMessages.run(ctx.settings.get<MaintenanceSettings>().readOldMessages),
      },
      {
        id: "purge",
        schedule: () => ({ cron: "15 3 * * *" }),
        catchUpMinutes: 12 * 60,
        run: async (ctx) => {
          const s = ctx.settings.get<MaintenanceSettings>();
          const messages = d.archive.purgeOlderThan(s.archiveDays);
          const kept = join(d.dataDir, "media", KEPT_MEDIA) + sep;
          const media = await purgeFilesOlderThan(join(d.dataDir, "media"), MEDIA_KEEP_DAYS, d.clock, (_, path) => !path.startsWith(kept));
          const logs = await purgeFilesOlderThan(join(d.dataDir, "logs"), s.logDays, d.clock, (n) => n.endsWith(".log"));
          const drafts = purgeDrafts(d.db, new Date(d.clock.now().getTime() - DAY_MS));
          const turns = d.db.prepare("DELETE FROM intent_log WHERE at < ?").run(new Date(d.clock.now().getTime() - s.logDays * DAY_MS).toISOString()).changes;
          d.log.info({ messages, media, logs, turns, drafts }, "retention purge done");
          const free = d.freeBytes ? await d.freeBytes() : await statfs(d.dataDir).then((v) => v.bavail * v.bsize);
          if (free < LOW_DISK_BYTES) {
            const gb = (free / GB).toFixed(1);
            d.alerts.raise({
              level: "warn",
              key: "disk.low",
              titleVi: "Ổ đĩa sắp đầy",
              detailVi: `Ổ đĩa chứa dữ liệu chỉ còn ${gb.replace(".", ",")} GB trống. Khi đầy, bot không lưu được gì nữa và sẽ dừng. Hãy báo Tri dọn bớt hoặc tăng dung lượng.`,
              titleEn: "The disk is nearly full",
              detailEn: `Only ${gb} GB are free on the disk that holds the data. Once it is full the bot can store nothing more and stops. Tell Tri to clear some room or to enlarge the disk.`,
            });
          }
        },
      },
      {
        id: "integrity",
        schedule: () => ({ cron: "0 4 * * *" }),
        catchUpMinutes: 12 * 60,
        run: () => {
          const result = integrityCheck(d.db);
          if (result !== "ok") {
            d.alerts.raise({ level: "critical", key: "db.integrity", titleVi: "Cơ sở dữ liệu có lỗi", detailVi: `Kiểm tra toàn vẹn hằng ngày báo: ${result}. Hãy báo Tri; bản sao lưu gần nhất vẫn còn.`, titleEn: "The database has errors", detailEn: `The daily integrity check reported: ${result}. Tell Tri; the latest backup is still there.` });
          }
          return Promise.resolve();
        },
      },
      {
        id: "ai-probe",
        // Once a day, not hourly: every probe is a paid call to the AI provider, and real calls raise their own errors.
        schedule: () => ({ cron: "20 7 * * *" }),
        catchUpMinutes: 30,
        run: async () => {
          if (!d.aiProbe || !(await d.hasAiKey())) return;
          let r: { ok: boolean; detail: string };
          try {
            r = await d.aiProbe();
          } catch (err) {
            r = { ok: false, detail: msgOf(err) };
          }
          if (!r.ok && !aiDown) {
            d.alerts.raise({ level: "warn", key: "ai.probe", titleVi: "Không gọi được AI", detailVi: `Kiểm tra AI hằng ngày thất bại: ${r.detail}. Các việc không cần AI vẫn chạy bình thường.`, titleEn: "AI cannot be reached", detailEn: `The daily AI check failed: ${r.detail}. Work that needs no AI runs as usual.` });
          }
          aiDown = !r.ok;
        },
      },
      {
        id: "clock-check",
        schedule: () => ({ cron: "5 * * * *" }),
        catchUpMinutes: 30,
        run: () => checkClock(),
      },
    );
  }

  const feature: FeatureDef = {
    id: CORE_MAINTENANCE_ID,
    version: "1.0.0",
    title: { vi: "Bảo trì hệ thống", en: "Core maintenance" },
    source: [],
    settings: {
      schema: maintenanceSettingsSchema, defaults: MAINTENANCE_DEFAULTS,
      fields: {
        archiveDays: { labelVi: "Giữ tin nhắn đã lưu (ngày)", labelEn: "Keep stored messages (days)", edit: "page" },
        logDays: { labelVi: "Giữ nhật ký (ngày)", labelEn: "Keep logs (days)", edit: "page" },
        readOldMessages: { labelVi: "Đọc lại tin cũ trong các nhóm (bản tạm, tắt đi là xoá, giữ tối đa 7 ngày)", labelEn: "Read the groups' older messages (a temporary copy: deleted when switched off, kept 7 days at most)", edit: "page" },
      },
    },
    defaultMode: "auto",
    managementOnly: true,
    jobs,
  };
  return { feature, checkClock };
}

/** The pack with the core features in front (they load first and are always enabled). */
export function withCoreFeatures<S>(pack: PackDef<S>, core: FeatureDef[]): PackDef<S> {
  return { ...pack, features: [...core, ...pack.features.filter((f) => !core.some((c) => c.id === f.id))] };
}
