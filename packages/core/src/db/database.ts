import Database from "better-sqlite3";
import { copyFileSync, renameSync, rmSync } from "node:fs";

export type Db = Database.Database;

/** Opens (creating if needed) a SQLite file with the platform's standard pragmas. */
export function openDatabase(file: string): Db {
  const db = new Database(file);
  try {
    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = NORMAL");
    db.pragma("foreign_keys = ON");
    db.pragma("busy_timeout = 5000");
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

/** Returns "ok", or the first problem SQLite reports. */
export function integrityCheck(db: Db): string {
  const rows = db.pragma("integrity_check") as { integrity_check: string }[];
  return rows[0]?.integrity_check ?? "no result";
}

/**
 * Replaces the database file with a backup. For the updater only: the caller must have closed every
 * connection to `dbFile` and stopped the bot. Removes `-wal` and `-shm`, then swaps the backup in
 * through a temporary file and a rename, so a crash never leaves a half-copied database.
 */
export function restoreDatabaseFile(dbFile: string, backupFile: string): void {
  const temp = `${dbFile}.restore-tmp`;
  try {
    copyFileSync(backupFile, temp);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
  rmSync(`${dbFile}-wal`, { force: true });
  rmSync(`${dbFile}-shm`, { force: true });
  renameSync(temp, dbFile);
}
