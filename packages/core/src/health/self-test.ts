import Database from "better-sqlite3";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, rmSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AiClient } from "../ai/types.js";
import { openDatabase, type Db } from "../db/database.js";
import { migrate, MigrationError, type Migration } from "../db/migrate.js";
import type { PackDef, PlatformLog } from "../features/feature.js";
import { offlinePlatform, PluginHost, selfTest, type LoadReport, type SelfTestReport } from "../features/plugin-host.js";
import { dropTestLimitOverrides } from "../outbox/settings.js";
import { coreMigrations } from "../settings/core-migrations.js";
import { loadMachineConfig } from "../settings/machine-config.js";
import type { OverrideProblem, SettingsRegistry } from "../settings/settings.js";
import type { Clock } from "../time/clock.js";
import { CORE_MAINTENANCE_ID, createCoreMaintenance, registerCoreSettings, withCoreFeatures } from "./maintenance.js";

/** Where the database lives inside a data folder. */
export const DB_FILE = join("db", "linglot.sqlite");

/** Written beside `db/` once a database with a schema exists: from then on a missing database is a loss, not a first start. */
export const DB_MARKER = "db-created";
export const DB_LOST_VI = "Cơ sở dữ liệu của bot bị mất (thư mục data\\db trống), dù máy này đã từng có. Bot không tự tạo cơ sở dữ liệu mới rỗng — báo Tri để khôi phục từ bản sao lưu";
export const DB_LOST_EN = "The bot's database is missing (the data\\db folder is empty) although this computer had one. The bot does not make a new empty one — tell Tri to restore it from a backup";

/**
 * True when the database file is gone although the install marker says this data folder had one (A10). Every path
 * that can create the database (the bot's start, `migrate`) checks this first and refuses: opening would make a new
 * empty database and the bot would run on it with nobody told.
 */
export function databaseLost(dataDir: string): boolean {
  return !existsSync(join(dataDir, DB_FILE)) && existsSync(join(dataDir, DB_MARKER));
}

/**
 * Copies a live database with SQLite's online backup API (never a file copy: the WAL may hold recent writes). The copy
 * is written to `<dest>.tmp`, flushed to disk and only then renamed, so a file under `destFile` is always complete
 * (the updater restores from it after a failed migration).
 */
export async function copyDatabase(srcFile: string, destFile: string): Promise<void> {
  const temp = `${destFile}.tmp`;
  rmSync(temp, { force: true });
  try {
    const src = new Database(srcFile, { readonly: true, fileMustExist: true });
    try {
      await src.backup(temp);
    } finally {
      src.close();
    }
    const fd = openSync(temp, "r+");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, destFile);
  } catch (err) {
    rmSync(temp, { force: true });
    throw err;
  }
}

const PRE_MIGRATE = /^pre-migrate-.*\.sqlite$/;

/** `data/backups/pre-migrate-<UTC time>.sqlite`: where a copy goes before migrations run. */
export function preMigrateBackupFile(dataDir: string, now: Date): string {
  mkdirSync(join(dataDir, "backups"), { recursive: true });
  return join(dataDir, "backups", `pre-migrate-${now.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15)}.sqlite`);
}

/** Keeps the newest `keep` (default 5) pre-migration copies. */
export function prunePreMigrateBackups(dataDir: string, keep = 5): void {
  const dir = join(dataDir, "backups");
  if (!existsSync(dir)) return;
  const names = readdirSync(dir).filter((n) => PRE_MIGRATE.test(n)).sort();
  for (const n of names.slice(0, Math.max(0, names.length - keep))) rmSync(join(dir, n), { force: true });
}

export type LoadPackOptions = {
  pack: PackDef<unknown>;
  /** Pack features to load; default all. The core features are always loaded. */
  enabled?: string[];
  clock: Clock;
  log: PlatformLog;
  ai: AiClient;
  assetsRoot: string;
  /** Migrations of other core packages (the AI ledger), owner "ai". */
  extraMigrations?: Migration[];
  /** Registers the settings scopes of other core packages (the AI settings). */
  registerSettings?: (settings: SettingsRegistry) => void;
};

export type MigrationRun = LoadReport & { applied: string[]; settings: SettingsRegistry };

/** Every feature id `load` uses: the core features, then the enabled pack features. */
export function enabledWithCore(pack: PackDef<unknown>, enabled?: string[]): string[] {
  return [CORE_MAINTENANCE_ID, ...(enabled ?? pack.features.map((f) => f.id)).filter((id) => id !== CORE_MAINTENANCE_ID)];
}

/**
 * Brings `db` up to date: core and AI migrations, the data repair `dropTestLimitOverrides`, then the pack's and every
 * enabled feature's (through the plugin host, which lints them). Nothing is started and nothing is sent. Core or AI
 * failures throw `MigrationError`; a feature whose migration fails is reported in `failed` (M6). Returns what was applied.
 */
export function migrateDatabase(db: Db, o: LoadPackOptions): MigrationRun {
  db.exec("CREATE TABLE IF NOT EXISTS _migrations (owner TEXT NOT NULL, id TEXT NOT NULL, applied_at TEXT NOT NULL, PRIMARY KEY (owner, id))");
  const done = (): string[] => (db.prepare("SELECT owner || '/' || id AS k FROM _migrations ORDER BY rowid").all() as { k: string }[]).map((r) => r.k);
  const before = new Set(done());
  const base = migrate(db, [...coreMigrations({ assetsRoot: o.assetsRoot }), ...(o.extraMigrations ?? [])], { clock: o.clock, ownerOrder: ["core", "ai"] });
  const broken = base.failures[0];
  if (broken) throw new MigrationError(broken.owner, broken.id, broken.error);
  dropTestLimitOverrides(db);
  const platform = offlinePlatform(db, o);
  registerCoreSettings(platform.settings);
  o.registerSettings?.(platform.settings);
  const host = new PluginHost(platform);
  const load = host.load(withCoreFeatures(o.pack, [createCoreMaintenance().feature]), enabledWithCore(o.pack, o.enabled));
  const applied = done().filter((k) => !before.has(k));
  return { ...load, applied, settings: platform.settings };
}

/** An override of a feature or setting this version no longer has: ignored, and no reason to refuse an update. */
const OVER_AND_DONE: ReadonlySet<string> = new Set(["unknown-scope", "unknown-path"]);

export type SelfTestRunOptions = LoadPackOptions & {
  /** The data folder whose machine config, overrides and database are checked. Without it only the pack is checked. */
  dataDir?: string;
};

export type SelfTestRun = {
  ok: boolean;
  linesVi: string[];
  report: SelfTestReport;
  overrides: OverrideProblem[];
  /** Absent when there is no data folder or it has no database yet. */
  migrations?: { applied: string[]; failed: { id: string; reasonVi: string }[] };
};

/**
 * The update gate (§7.4 step 4) and `bot self-test`: loads every feature into a throwaway database, renders every
 * template with its sample, runs each feature's self-test, then (with a data folder) checks its machine config,
 * migrates a backup-API copy of its database and validates its stored overrides against this version's schemas.
 * No network, no sign-in, nothing sent; the live database is only read.
 */
export async function runSelfTest(o: SelfTestRunOptions): Promise<SelfTestRun> {
  const lines: string[] = [];
  let failures = 0;
  const fail = (line: string): void => {
    failures++;
    lines.push(`✗ ${line}`);
  };

  const pack = withCoreFeatures(o.pack, [createCoreMaintenance().feature]);
  const report = await selfTest(pack, { clock: o.clock, log: o.log, ai: o.ai, assetsRoot: o.assetsRoot, enabled: enabledWithCore(o.pack, o.enabled) });
  for (const f of report.features) {
    if (!f.loaded) {
      fail(`Tính năng ${f.id}: không nạp được. ${f.reasonVi ?? ""}`.trim());
      continue;
    }
    const bad = f.templates.filter((t) => !t.ok);
    for (const t of bad) fail(`Tính năng ${f.id}: ${t.errorVi ?? `mẫu ${t.name} lỗi`}`);
    if (f.selfTest === "failed") fail(`Tính năng ${f.id}: ${f.errorVi ?? "tự kiểm tra thất bại"}`);
    if (bad.length === 0 && f.selfTest !== "failed") {
      lines.push(`✓ Tính năng ${f.id}: đã nạp, ${f.templates.length} mẫu tin hiển thị được${f.selfTest === "passed" ? ", tự kiểm tra đạt" : ""}.`);
    }
  }
  if (report.pack.selfTest === "failed") fail(report.pack.errorVi ?? `Tự kiểm tra của gói ${o.pack.id} thất bại`);
  else if (report.pack.selfTest === "passed") lines.push(`✓ Gói ${o.pack.id}: tự kiểm tra đạt.`);

  let overrides: OverrideProblem[] = [];
  let migrations: SelfTestRun["migrations"];
  if (o.dataDir !== undefined) {
    try {
      loadMachineConfig(o.dataDir);
      lines.push("✓ Cấu hình máy (machine.yaml) hợp lệ.");
    } catch (err) {
      fail(`Cấu hình máy (machine.yaml) lỗi: ${err instanceof Error ? err.message : String(err)}`);
    }

    const dbFile = join(o.dataDir, DB_FILE);
    if (!existsSync(dbFile)) {
      lines.push(`– Chưa có cơ sở dữ liệu trong ${o.dataDir}; bỏ qua bước thử cập nhật và kiểm tra cài đặt.`);
    } else {
      const work = await mkdtemp(join(tmpdir(), "linglot-self-test-"));
      try {
        const copyFile = join(work, "copy.sqlite");
        await copyDatabase(dbFile, copyFile);
        const db = openDatabase(copyFile);
        try {
          const run = migrateDatabase(db, o);
          migrations = { applied: run.applied, failed: run.failed };
          if (run.failed.length === 0) lines.push(`✓ Cập nhật cơ sở dữ liệu chạy được trên bản sao (${run.applied.length} bản cập nhật mới).`);
          for (const f of run.failed) fail(`Cập nhật cơ sở dữ liệu cho ${f.id} thất bại trên bản sao: ${f.reasonVi}`);
          overrides = run.settings.validateOverrides();
        } finally {
          db.close();
        }
      } catch (err) {
        fail(`Không thử được cập nhật cơ sở dữ liệu trên bản sao: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        await rm(work, { recursive: true, force: true });
      }
      for (const p of overrides) {
        if (OVER_AND_DONE.has(p.problem)) lines.push(`! ${p.messageVi}`);
        else fail(p.messageVi);
      }
      if (!overrides.some((p) => !OVER_AND_DONE.has(p.problem))) lines.push("✓ Các cài đặt riêng của máy này hợp lệ với bản này.");
    }
  }

  lines.push(failures === 0 ? "Tự kiểm tra: ĐẠT." : `Tự kiểm tra: KHÔNG ĐẠT (${failures} lỗi).`);
  return { ok: failures === 0, linesVi: lines, report, overrides, ...(migrations ? { migrations } : {}) };
}
