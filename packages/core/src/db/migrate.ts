import type { Db } from "./database.js";
import type { Clock } from "../time/clock.js";

export type Migration = {
  /** "core", "ai", "pack:<id>" or a feature id. */
  owner: string;
  /** For example "001_init". Sorted as text within an owner. */
  id: string;
  sql: string;
};

export type MigrationFailure = { owner: string; id: string; error: Error };

export type MigrateOptions = {
  /** Application order of owners: core, ai, pack:<id>, then features in load order. Unknown owners go last, alphabetically. */
  ownerOrder: string[];
  /** Source of the `applied_at` timestamp. */
  clock: Pick<Clock, "now">;
  /** Called once, before the first pending migration runs (callers pass a backup function). */
  beforeFirst?: () => void;
};

export type MigrateResult = {
  /** "owner/id" of every migration applied by this call, in order. */
  applied: string[];
  /** Failed migrations; each one rolled back alone and the rest of its owner was skipped. */
  failures: MigrationFailure[];
};

/** A core migration failed: the bot cannot run without its core schema. */
export class MigrationError extends Error {
  constructor(
    readonly owner: string,
    readonly id: string,
    cause: Error,
  ) {
    super(`Migration ${owner}/${id} failed: ${cause.message}`, { cause });
    this.name = "MigrationError";
  }
}

function sortMigrations(migrations: Migration[], ownerOrder: string[]): Migration[] {
  const rank = (owner: string): number => {
    const i = ownerOrder.indexOf(owner);
    return i === -1 ? ownerOrder.length : i;
  };
  return [...migrations].sort((a, b) => {
    const byRank = rank(a.owner) - rank(b.owner);
    if (byRank !== 0) return byRank;
    if (a.owner !== b.owner) return a.owner < b.owner ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/**
 * Applies pending migrations, one transaction each, recording each in `_migrations` inside the same
 * transaction. A failing feature migration is rolled back alone and reported in `failures`; a failing
 * core migration throws `MigrationError`. Never restores files: whole-database restore belongs to the updater.
 */
export function migrate(db: Db, migrations: Migration[], opts: MigrateOptions): MigrateResult {
  const seen = new Set<string>();
  for (const m of migrations) {
    const key = `${m.owner}/${m.id}`;
    if (seen.has(key)) throw new Error(`Duplicate migration ${key}`);
    seen.add(key);
  }

  db.exec("CREATE TABLE IF NOT EXISTS _migrations (owner TEXT NOT NULL, id TEXT NOT NULL, applied_at TEXT NOT NULL, PRIMARY KEY (owner, id))");
  const done = new Set(
    (db.prepare("SELECT owner, id FROM _migrations").all() as { owner: string; id: string }[]).map((r) => `${r.owner}/${r.id}`),
  );
  const record = db.prepare("INSERT INTO _migrations (owner, id, applied_at) VALUES (?, ?, ?)");

  const applied: string[] = [];
  const failures: MigrationFailure[] = [];
  const failedOwners = new Set<string>();
  let started = false;

  for (const m of sortMigrations(migrations, opts.ownerOrder)) {
    if (done.has(`${m.owner}/${m.id}`) || failedOwners.has(m.owner)) continue;
    if (!started) {
      started = true;
      opts.beforeFirst?.();
    }
    try {
      db.transaction(() => {
        db.exec(m.sql);
        record.run(m.owner, m.id, opts.clock.now().toISOString());
      })();
      applied.push(`${m.owner}/${m.id}`);
    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e));
      if (m.owner === "core") throw new MigrationError(m.owner, m.id, error);
      failedOwners.add(m.owner);
      failures.push({ owner: m.owner, id: m.id, error });
    }
  }
  return { applied, failures };
}
