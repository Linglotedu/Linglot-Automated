import { execFileSync } from "node:child_process";
import { changedReleasedMigrations } from "./released-migrations.js";

const git = (...args: string[]): string => execFileSync("git", ["-c", "core.quotePath=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

let tag = "";
try {
  tag = git("describe", "--tags", "--match", "v*", "--abbrev=0");
} catch {
  // no release yet: nothing is immutable
}
if (!tag) {
  console.log("Released migrations OK (no release tag yet).");
} else {
  const bad = changedReleasedMigrations(git("diff", "--name-status", "--no-renames", tag, "HEAD").split("\n").filter(Boolean));
  if (bad.length > 0) {
    console.error(`These migrations were released in ${tag} and must not change (add a new migration instead):\n${bad.map((p) => `  ${p}`).join("\n")}`);
    process.exit(1);
  }
  console.log(`Released migrations OK (compared with ${tag}).`);
}
