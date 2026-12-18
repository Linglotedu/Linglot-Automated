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
  return parseManifest(raw, file);
}

/** Checks a parsed manifest (from a version folder or a release asset); `where` names it in the error. */
export function parseManifest(raw: unknown, where: string): ReleaseManifest {
  const m = raw as Record<string, unknown> | null;
  if (typeof m !== "object" || m === null) throw new Error(`${where} is not an object`);
  for (const k of STRINGS) if (typeof m[k] !== "string") throw new Error(`${where}: "${k}" must be a string`);
  if (typeof m.build !== "number" || !Number.isInteger(m.build) || m.build < 0) throw new Error(`${where}: "build" must be a non-negative integer`);
  return m as ReleaseManifest;
}

/**
 * Compares two version strings by their numbers in order ("2026.12.20-57" < "2026.12.21-3", "2" < "10"); for
 * `minLauncher` against the running launcher's version. Release versions themselves are compared by `build` only.
 */
export function compareVersions(a: string, b: string): number {
  const na = a.match(/\d+/g)?.map(Number) ?? [];
  const nb = b.match(/\d+/g)?.map(Number) ?? [];
  for (let i = 0; i < Math.max(na.length, nb.length); i++) {
    const d = (na[i] ?? 0) - (nb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}
