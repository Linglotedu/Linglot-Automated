import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { lintAdditive, lintFeatureTables } from "../../packages/core/src/db/additive-lint.js";

const root = resolve(import.meta.dirname, "../..");
const skip = new Set(["node_modules", ".git", ".tools", "dist", ".superpowers"]);

/** Every `.sql` file that sits directly inside a directory named `migrations`. */
function findMigrationFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!skip.has(entry.name)) found.push(...findMigrationFiles(join(dir, entry.name)));
    } else if (entry.isFile() && entry.name.endsWith(".sql") && dir.split(/[\\/]/).pop() === "migrations") {
      found.push(join(dir, entry.name));
    }
  }
  return found;
}

/** The feature id for a repo-relative path under packs/<pack>/features/<id>/migrations/, else undefined. */
function featureId(repoPath: string): string | undefined {
  return /^packs\/[^/]+\/features\/([^/]+)\/migrations\/[^/]+\.sql$/.exec(repoPath.replace(/\\/g, "/"))?.[1];
}

const temps: string[] = [];
afterEach(() => {
  for (const t of temps.splice(0)) rmSync(t, { recursive: true, force: true });
});

describe("migration files", () => {
  it("finder locates migrations/*.sql files and skips other places", () => {
    const tmp = mkdtempSync(join(tmpdir(), "linglot-migs-"));
    temps.push(tmp);
    mkdirSync(join(tmp, "packs/x/migrations"), { recursive: true });
    mkdirSync(join(tmp, "node_modules/y/migrations"), { recursive: true });
    mkdirSync(join(tmp, "other"), { recursive: true });
    writeFileSync(join(tmp, "packs/x/migrations/001_init.sql"), "CREATE TABLE a (id TEXT)");
    writeFileSync(join(tmp, "node_modules/y/migrations/001.sql"), "DROP TABLE a");
    writeFileSync(join(tmp, "other/001.sql"), "DROP TABLE a");
    expect(findMigrationFiles(tmp).map((f) => relative(tmp, f).replace(/\\/g, "/"))).toEqual(["packs/x/migrations/001_init.sql"]);
  });

  it("every migration in the repository is additive", () => {
    const problems = findMigrationFiles(root).flatMap((file) =>
      lintAdditive(readFileSync(file, "utf8")).map((p) => `${relative(root, file)}: ${p}`),
    );
    expect(problems).toEqual([]);
  });

  it("feature migrations only create tables and indexes with their own prefix", () => {
    const problems = findMigrationFiles(root).flatMap((file) => {
      const id = featureId(relative(root, file));
      return id === undefined ? [] : lintFeatureTables(readFileSync(file, "utf8"), id).map((p) => `${relative(root, file)}: ${p}`);
    });
    expect(problems).toEqual([]);
  });

  it("featureId reads the id from packs/<pack>/features/<id>/migrations/", () => {
    expect(featureId("packs/linglot/features/control-room/migrations/001.sql")).toBe("control-room");
    expect(featureId("packs/linglot/migrations/001.sql")).toBeUndefined();
    expect(featureId("packages/core/migrations/001.sql")).toBeUndefined();
  });
});
