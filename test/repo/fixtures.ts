import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const fixturesRoot = join(import.meta.dirname, "fixtures");

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

/**
 * Loads a fixture tree. Files are stored as `<virtual path>.fixture` so that no tool treats them as
 * real sources (they contain deliberate violations); the suffix is stripped to get the virtual repo path.
 */
export function fixtureFiles(dir: string): { path: string; bytes: Buffer }[] {
  const root = join(fixturesRoot, dir);
  return walk(root).map((file) => ({
    path: relative(root, file).replaceAll("\\", "/").replace(/\.fixture$/, ""),
    bytes: readFileSync(file),
  }));
}

export function fixtureSources(dir: string): { path: string; source: string }[] {
  return fixtureFiles(dir).map(({ path, bytes }) => ({ path, source: bytes.toString("utf8") }));
}
