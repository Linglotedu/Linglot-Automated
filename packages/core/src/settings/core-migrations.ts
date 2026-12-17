import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Migration } from "../db/migrate.js";

export type CoreMigrationsOptions = {
  /** Folder that holds `migrations/`. Bundled builds pass their `assets/` folder; default is the package's own folder. */
  assetsRoot?: string;
};

/** Reads the core migrations (`NNN_name.sql`, owner "core") from disk. */
export function coreMigrations(opts: CoreMigrationsOptions = {}): Migration[] {
  const folder = opts.assetsRoot
    ? join(opts.assetsRoot, "migrations")
    : join(dirname(fileURLToPath(import.meta.url)), "..", "..", "migrations");
  return readdirSync(folder)
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .sort()
    .map((f) => ({ owner: "core", id: f.slice(0, -4), sql: readFileSync(join(folder, f), "utf8") }));
}
