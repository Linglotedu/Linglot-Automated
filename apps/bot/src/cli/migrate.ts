import { existsSync, mkdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyDatabase, DB_FILE, migrateDatabase, openDatabase, type MigrationRun } from "@linglot/core";
import { acquireBotLock, BotLockedError } from "@linglot/runtime";
import { loadOptions, stamp, type Command } from "./common.js";

const describe = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * `migrate [--dry-run] [--data <dir>]`: runs pending migrations (core, AI, pack, features). The bot must be stopped
 * (the data folder's lock is taken). The database is first copied with the SQLite backup API to
 * `data/backups/pre-migrate-<time>.sqlite`; restoring it is the updater's job (M6). `--dry-run` migrates a copy and
 * prints what would change. Exit 1 when anything failed.
 */
export const migrateCommand: Command = async (env, { flags, dataDir }) => {
  const dbFile = join(dataDir, DB_FILE);
  const print = (run: MigrationRun, verb: string): number => {
    if (run.applied.length === 0) env.out("Không có bản cập nhật cơ sở dữ liệu nào đang chờ.");
    else {
      env.out(`${verb} ${run.applied.length} bản cập nhật cơ sở dữ liệu:`);
      for (const m of run.applied) env.out(`  ${m}`);
    }
    for (const f of run.failed) env.err(`✗ ${f.id}: ${f.reasonVi}`);
    return run.failed.length === 0 ? 0 : 1;
  };

  if (flags["dry-run"]) {
    const work = await mkdtemp(join(tmpdir(), "linglot-migrate-"));
    try {
      const copy = join(work, "copy.sqlite");
      if (existsSync(dbFile)) await copyDatabase(dbFile, copy);
      const db = openDatabase(copy);
      try {
        return print(migrateDatabase(db, loadOptions(env)), "Sẽ chạy");
      } catch (err) {
        env.err(`✗ Cập nhật cơ sở dữ liệu thất bại trên bản sao: ${describe(err)}`);
        return 1;
      } finally {
        db.close();
      }
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }

  let lock;
  try {
    lock = acquireBotLock(dataDir, { startedAt: env.clock.now().toISOString() });
  } catch (err) {
    if (err instanceof BotLockedError) {
      env.err(`Bot đang chạy trên thư mục dữ liệu này; dừng bot trước khi cập nhật cơ sở dữ liệu. (${err.messageVi})`);
      return 1;
    }
    throw err;
  }
  try {
    mkdirSync(join(dataDir, "db"), { recursive: true });
    if (existsSync(dbFile)) {
      mkdirSync(join(dataDir, "backups"), { recursive: true });
      const backup = join(dataDir, "backups", `pre-migrate-${stamp(env.clock)}.sqlite`);
      await copyDatabase(dbFile, backup);
      env.out(`Đã sao lưu cơ sở dữ liệu: ${backup}`);
    }
    const db = openDatabase(dbFile);
    try {
      return print(migrateDatabase(db, loadOptions(env)), "Đã chạy");
    } catch (err) {
      env.err(`✗ Cập nhật cơ sở dữ liệu thất bại: ${describe(err)}`);
      return 1;
    } finally {
      db.close();
    }
  } finally {
    lock.release();
  }
};
