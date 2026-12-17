import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { findBoundaryViolations, type Violation } from "./boundaries.js";
import { findEncodingViolations } from "./encoding.js";

const SKIPPED_DIRS = new Set(["node_modules", ".git", ".tools", ".superpowers", "zalo-bot", "dist"]);
const FIXTURES = "test/repo/fixtures/";

export const repoRoot = resolve(import.meta.dirname, "../..");

/** Tracked and not-yet-tracked (but not ignored) files, as forward-slash paths relative to the root. */
export function listRepoFiles(root: string = repoRoot): string[] {
  const out = execFileSync("git", ["-c", "core.quotePath=false", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return [...new Set(out.split("\0").filter(Boolean))].filter(
    (path) => !path.startsWith(FIXTURES) && !path.split("/").some((part) => SKIPPED_DIRS.has(part)) && existsSync(join(root, path)),
  );
}

export function scanRepo(root: string = repoRoot): Violation[] {
  const paths = listRepoFiles(root);
  const sources = paths.map((path) => ({
    path,
    source: /\.m?ts$/.test(path) ? readFileSync(join(root, path), "utf8") : "",
  }));
  const binaries = paths
    .filter((path) => /\.(cmd|ps1)$/.test(path))
    .map((path) => ({ path, bytes: readFileSync(join(root, path)) }));
  return [...findBoundaryViolations(sources), ...findEncodingViolations(binaries)];
}
