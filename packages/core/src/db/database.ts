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
  return cacheStatements(db);
}

/** Compiled statements kept per connection. The SQL texts are few; the bound only guards against generated ones. */
const STATEMENTS_KEPT = 1000;
/** Methods that change a statement or keep it busy: from then on it belongs to its caller alone. */
const CLAIMING = ["pluck", "expand", "raw", "bind", "safeIntegers", "iterate"] as const;

/**
 * Makes `db.prepare` give back the statement it compiled before for the same SQL. Compiling was most of the bot's work
 * (every minute job reads its row several times). SQLite itself compiles a kept statement again after a schema change.
 */
function cacheStatements(db: Db): Db {
  const kept = new Map<string, Database.Statement>();
  const compile = db.prepare.bind(db) as (sql: string) => Database.Statement;
  const prepare = (sql: string): Database.Statement => {
    const known = kept.get(sql);
    if (known) return known;
    const made = compile(sql);
    for (const name of CLAIMING) {
      const original = (made as unknown as Record<string, unknown>)[name] as ((...args: unknown[]) => unknown) | undefined;
      if (typeof original !== "function") continue;
      Object.defineProperty(made, name, {
        value: (...args: unknown[]): unknown => {
          if (kept.get(sql) === made) kept.delete(sql);
          return original.apply(made, args);
        },
      });
    }
    if (kept.size >= STATEMENTS_KEPT) kept.delete(kept.keys().next().value as string);
    kept.set(sql, made);
    return made;
  };
  db.prepare = prepare as Db["prepare"];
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
