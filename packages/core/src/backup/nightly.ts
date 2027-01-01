import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Db } from "../db/database.js";
import { integrityCheck } from "../db/database.js";
import type { AlertInput } from "../alerts/alerts.js";
import type { JobDef, Kept, PlatformLog } from "../features/feature.js";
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
  /** What lives elsewhere and is kept in the off-site folder too; there alone, for only there it is encrypted. */
  kept?: () => readonly Kept[];
  version?: string;
  host?: string;
  keep?: number;
};

async function prune(dir: string, pattern: RegExp, keep: number): Promise<void> {
  const names = (await readdir(dir)).filter((n) => pattern.test(n)).sort();
  for (const n of names.slice(0, Math.max(0, names.length - keep))) await rm(join(dir, n), { force: true });
}

/** A moment in Vietnam time as it stands in the names of backups, so that names sort by age. */
const stampOf = (now: Date): string => ((p) => `${p.y}${two(p.m)}${two(p.d)}-${two(p.hh)}${two(p.mm)}${two(now.getUTCSeconds())}`)(vnParts(now));
/** The name of an ordinary backup made at `now`. */
export const backupName = (now: Date): string => `linglot-${stampOf(now)}.tar.gz`;

/** Encrypts `file` into the off-site folder as `<name>.lglbk` and keeps the newest `keep` of its kind there. */
export async function copyOffsite(o: { file: string; name: string; copyDir: string; passphrase: string; keep?: number; kind?: RegExp }): Promise<void> {
  // A drive root (E:\) always exists, and Node on Windows refuses mkdir on one even with recursive.
  if (!existsSync(o.copyDir)) await mkdir(o.copyDir, { recursive: true });
  await encryptFile(o.file, join(o.copyDir, `${o.name}.lglbk`), o.passphrase);
  await prune(o.copyDir, o.kind ?? OFFSITE_NAME, o.keep ?? KEEP_BACKUPS);
}

/** Local backup without secrets, integrity check, optional encrypted off-site copy with what lives elsewhere, pruning to the newest 30. */
export function createNightlyBackup(d: NightlyDeps): { run(): Promise<{ file: string }> ; job: JobDef } {
  const keep = d.keep ?? KEEP_BACKUPS;
  let warnedNoPassphrase = false;
  /** One that fails does not touch the others, nor the bot's own backup. */
  async function keepToo(k: Kept, copyDir: string, passphrase: string): Promise<void> {
    const stage = await mkdtemp(join(d.dataDir, ".backup-stage-"));
    try {
      const file = join(stage, k.name);
      if (!(await k.write(file))) return;
      await copyOffsite({ file, name: `${k.name}-${stampOf(d.clock.now())}.${k.ending}`, copyDir, passphrase, keep, kind: new RegExp(`^${k.name}-\\d{8}-\\d{6}\\.`) });
      d.log.info({ kept: k.name }, "nightly copy done");
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      d.log.error({ kept: k.name, err: why }, "nightly copy failed");
      d.alerts.raise({ level: "warn", key: `backup.kept.${k.name}`, titleVi: `Chưa sao lưu được ${k.titleVi}`, detailVi: `${why}. Đêm mai bot làm lại; các bản trước vẫn còn.`, titleEn: `No backup of ${k.titleEn}`, detailEn: `${why}. The bot tries again tomorrow night; the earlier copies are still there.` });
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  }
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
          for (const k of d.kept?.() ?? []) await keepToo(k, copyDir, pass);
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
