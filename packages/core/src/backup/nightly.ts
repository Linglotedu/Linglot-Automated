import { existsSync } from "node:fs";
import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Db } from "../db/database.js";
import { integrityCheck } from "../db/database.js";
import type { AlertInput } from "../alerts/alerts.js";
import type { JobDef, PlatformLog } from "../features/feature.js";
import type { Clock } from "../time/clock.js";
import { vnParts } from "../time/vn-time.js";
import { createBackup } from "./backup.js";
import { encryptFile } from "./crypto.js";

const KEEP_BACKUPS = 30;
const LOCAL_NAME = /^linglot-\d{8}-\d{6}\.tar\.gz$/;
/** Made by hand or before an update, and what was there before a restore: kept as long as the nightly ones, each kind by itself. */
const OTHER_NAMES = [/^linglot-manual-\d{8}-\d{6}\.tar\.gz$/, /^linglot-truoc-khoi-phuc-\d{8}-\d{6}\.tar\.gz$/];
const OFFSITE_NAME = /^linglot-\d{8}-\d{6}\.tar\.gz\.lglbk$/;
const two = (n: number): string => String(n).padStart(2, "0");

type NightlyDeps = {
  dataDir: string;
  db: Db;
  clock: Clock;
  log: PlatformLog;
  alerts: { raise(a: AlertInput): void };
  /** Read for every run, so a change to machine.yaml applies without a restart. */
  backupCopyDir: () => string | undefined;
  /** Reads a secret by name (BACKUP_PASSPHRASE). */
  getSecret: (name: string) => Promise<string | undefined>;
  version?: string;
  host?: string;
  keep?: number;
};

async function prune(dir: string, pattern: RegExp, keep: number): Promise<void> {
  const names = (await readdir(dir)).filter((n) => pattern.test(n)).sort();
  for (const n of names.slice(0, Math.max(0, names.length - keep))) await rm(join(dir, n), { force: true });
}

/** The name of an ordinary backup made at `now`, in Vietnam time, so names sort by age. */
export function backupName(now: Date): string {
  const p = vnParts(now);
  return `linglot-${p.y}${two(p.m)}${two(p.d)}-${two(p.hh)}${two(p.mm)}${two(now.getUTCSeconds())}.tar.gz`;
}

/** Encrypts `file` into the off-site folder as `<name>.lglbk` and keeps the newest `keep` copies there. */
export async function copyOffsite(o: { file: string; name: string; copyDir: string; passphrase: string; keep?: number }): Promise<void> {
  // A drive root (E:\) always exists, and Node on Windows refuses mkdir on one even with recursive.
  if (!existsSync(o.copyDir)) await mkdir(o.copyDir, { recursive: true });
  await encryptFile(o.file, join(o.copyDir, `${o.name}.lglbk`), o.passphrase);
  await prune(o.copyDir, OFFSITE_NAME, o.keep ?? KEEP_BACKUPS);
}

/** Local backup without secrets, integrity check, optional encrypted off-site copy, pruning to the newest 30. */
export function createNightlyBackup(d: NightlyDeps): { run(): Promise<{ file: string }> ; job: JobDef } {
  const keep = d.keep ?? KEEP_BACKUPS;
  let warnedNoPassphrase = false;
  async function run(): Promise<{ file: string }> {
    const name = backupName(d.clock.now());
    const dir = join(d.dataDir, "backups");
    await mkdir(dir, { recursive: true });
    const file = join(dir, name);
    await createBackup({ clock: d.clock, dataDir: d.dataDir, outFile: file, includeMedia: false, db: d.db, ...(d.version !== undefined && { version: d.version }), ...(d.host !== undefined && { host: d.host }) });
    const check = integrityCheck(d.db);
    if (check !== "ok") d.alerts.raise({ level: "critical", key: "backup.integrity", titleVi: "Cơ sở dữ liệu có lỗi", detailVi: `Kiểm tra toàn vẹn sau khi sao lưu báo: ${check}`, titleEn: "The database has errors", detailEn: `The integrity check after the backup reported: ${check}` });
    for (const kind of [LOCAL_NAME, ...OTHER_NAMES]) await prune(dir, kind, keep);

    const copyDir = d.backupCopyDir();
    if (copyDir) {
      try {
        const pass = await d.getSecret("BACKUP_PASSPHRASE");
        if (!pass) {
          if (!warnedNoPassphrase) {
            warnedNoPassphrase = true;
            d.alerts.raise({ level: "warn", key: "backup.offsite.no-passphrase", titleVi: "Chưa sao lưu ra nơi khác", detailVi: "Đã đặt thư mục sao lưu ngoài máy nhưng thiếu mật khẩu BACKUP_PASSPHRASE nên bỏ qua bản sao.", titleEn: "No off-site backup", detailEn: "An off-site backup folder is set but the BACKUP_PASSPHRASE password is missing, so the copy was skipped." });
          }
        } else {
          warnedNoPassphrase = false;
          await copyOffsite({ file, name, copyDir, passphrase: pass, keep });
        }
      } catch (e) {
        d.log.error({ err: e instanceof Error ? e.message : String(e) }, "off-site backup copy failed");
        d.alerts.raise({ level: "warn", key: "backup.offsite.failed", titleVi: "Sao chép bản sao lưu ra ngoài thất bại", detailVi: e instanceof Error ? e.message : String(e), titleEn: "Copying the backup off-site failed", detailEn: e instanceof Error ? e.message : String(e) });
      }
    }
    d.log.info({ file }, "nightly backup done");
    return { file };
  }
  const job: JobDef = {
    id: "nightly-backup",
    schedule: () => ({ cron: "30 2 * * *" }),
    catchUpMinutes: 6 * 60,
    run: async () => { await run(); },
  };
  return { run, job };
}
