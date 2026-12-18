import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse, stringify } from "yaml";

/**
 * Sets (or, with `undefined`, removes) top-level keys of `data/config/machine.yaml` and keeps every other key.
 * Written through a temporary file and a rename, so a crash never leaves half a file. Comments in the file are not kept.
 */
export function updateMachineYaml(dataDir: string, changes: Record<string, string | undefined>): void {
  const dir = join(dataDir, "config");
  const file = join(dir, "machine.yaml");
  const current: unknown = existsSync(file) ? parse(readFileSync(file, "utf8")) : {};
  const obj: Record<string, unknown> = typeof current === "object" && current !== null && !Array.isArray(current) ? { ...(current as Record<string, unknown>) } : {};
  for (const [k, v] of Object.entries(changes)) {
    if (v === undefined) delete obj[k];
    else obj[k] = v;
  }
  mkdirSync(dir, { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, stringify(obj));
  renameSync(tmp, file);
}
