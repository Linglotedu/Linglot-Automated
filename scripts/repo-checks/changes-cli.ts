import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkNewNote, missingChangeNote } from "./changes.js";
const repoRoot = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();

function git(...args: string[]): string {
  return execFileSync("git", ["-c", "core.quotePath=false", ...args], { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

function baseRevision(): string {
  try {
    const tag = git("describe", "--tags", "--match", "v*", "--abbrev=0");
    if (tag) return tag;
  } catch {
    // no release tag yet
  }
  return git("rev-list", "--max-parents=0", "HEAD").split("\n")[0] ?? "HEAD";
}

const base = baseRevision();
const changed: string[] = [];
const added: string[] = [];
for (const line of git("diff", "--name-status", "--no-renames", base, "HEAD").split("\n").filter(Boolean)) {
  const [status, path] = line.split("\t");
  if (!path) continue;
  changed.push(path);
  if (status === "A" && path.startsWith("changes/")) added.push(path);
}

const problems: string[] = [];
for (const path of added.filter((p) => !p.endsWith("/README.md"))) {
  try {
    checkNewNote(readFileSync(join(repoRoot, path), "utf8"));
  } catch (error) {
    problems.push(`${path}: ${(error as Error).message}`);
  }
}
if (missingChangeNote(changed, added)) {
  problems.push(`Code changed since ${base} but no changes/YYYY-MM-DD-<slug>.md note was added (see changes/README.md).`);
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`Change notes OK (compared with ${base}).`);
