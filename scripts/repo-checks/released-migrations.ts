/** `git diff --name-status --no-renames <tag> HEAD` lines for migration files (`.../migrations/NNN_x.sql`) that changed or vanished. */
const MIGRATION = /(^|\/)migrations\/[^/]+\.sql$/;

/**
 * A migration that existed at the latest release tag is immutable (an older bundle must keep working on a database a
 * newer one migrated, and every machine has already run it): only added files are allowed. Returns the offending paths.
 */
export function changedReleasedMigrations(nameStatusLines: string[]): string[] {
  const bad: string[] = [];
  for (const line of nameStatusLines) {
    const [status, path] = line.split("\t");
    if (!path || status === "A" || !MIGRATION.test(path)) continue;
    if (path.startsWith("node_modules/")) continue;
    bad.push(path);
  }
  return bad;
}
