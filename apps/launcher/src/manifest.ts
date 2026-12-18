import { readFileSync } from "node:fs";
import { join } from "node:path";

/** `manifest.json` in a version folder (produced by the release build; the updater reads it). Versions compare by `build` only. */
export type ReleaseManifest = { version: string; build: number; commit: string; node: string; minLauncher: string; createdAt: string };

const STRINGS = ["version", "commit", "node", "minLauncher", "createdAt"] as const;

/** Reads and checks `<versionDir>/manifest.json`; throws a readable error when it is missing or malformed. */
export function readManifest(versionDir: string): ReleaseManifest {
  const file = join(versionDir, "manifest.json");
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`Cannot read ${file}: ${err instanceof Error ? err.message : String(err)}`);
  }
  const m = raw as Record<string, unknown> | null;
  if (typeof m !== "object" || m === null) throw new Error(`${file} is not an object`);
  for (const k of STRINGS) if (typeof m[k] !== "string") throw new Error(`${file}: "${k}" must be a string`);
  if (typeof m.build !== "number" || !Number.isInteger(m.build) || m.build < 0) throw new Error(`${file}: "build" must be a non-negative integer`);
  return m as ReleaseManifest;
}
