import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, type Db } from "../db/database.js";
import { migrate } from "../db/migrate.js";
import { coreMigrations } from "../settings/core-migrations.js";
import { SettingsRegistry } from "../settings/settings.js";
import { applyOutboxLimits, registerOutboxSettings, SMALL_OUTBOX_LIMITS } from "./settings.js";

/** Test helper: a migrated database and a settings registry with the outbox scope. */
export function outboxFixture(clock: { now(): Date }): { db: Db; settings: SettingsRegistry; cleanup(): void } {
  const dir = mkdtempSync(join(tmpdir(), "linglot-outbox-"));
  const db = openDatabase(join(dir, "o.db"));
  migrate(db, coreMigrations(), { clock, ownerOrder: ["core"] });
  const settings = new SettingsRegistry(db, { now: () => clock.now(), logger: { warn: () => {} } });
  registerOutboxSettings(settings);
  applyOutboxLimits(settings, SMALL_OUTBOX_LIMITS);
  return {
    db,
    settings,
    cleanup() {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
