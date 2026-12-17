import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Migration } from "@linglot/core";

/** Reads the AI package's migrations (owner "ai"). Bundled builds pass their `assets/` folder. */
export function aiMigrations(opts: { assetsRoot?: string } = {}): Migration[] {
  const folder = opts.assetsRoot
    ? join(opts.assetsRoot, "migrations", "ai")
    : join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");
  return readdirSync(folder)
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .sort()
    .map((f) => ({ owner: "ai", id: f.slice(0, -4), sql: readFileSync(join(folder, f), "utf8") }));
}
