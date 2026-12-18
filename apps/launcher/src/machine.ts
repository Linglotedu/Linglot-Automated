import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The same default as `machine.yaml`'s schema in packages/core. */
export const DEFAULT_RELEASE_REPO = "thaitri2005/Linglot-Automated";

/**
 * `releaseRepo` from `<dataDir>/config/machine.yaml`. The launcher has no YAML parser (Node built-ins only), so it reads
 * just this one top-level `key: value` line; anything unexpected falls back to the default.
 */
export function readReleaseRepo(dataDir: string): string {
  let text: string;
  try {
    text = readFileSync(join(dataDir, "config", "machine.yaml"), "utf8");
  } catch {
    return DEFAULT_RELEASE_REPO;
  }
  const m = /^releaseRepo:[ \t]*(["']?)([A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*)\1[ \t]*(?:#.*)?\r?$/m.exec(text);
  return m?.[2] ?? DEFAULT_RELEASE_REPO;
}
