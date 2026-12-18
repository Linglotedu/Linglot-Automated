import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

let seq = 0;

/**
 * Writes `<dataDir>/alerts/pending/<name>.json` through `.json.tmp` and a rename (the bot's alerts drain it), in Vietnamese
 * and English like every alert. Returns false on failure.
 */
export function writePendingAlert(dataDir: string, a: { level: "warn" | "critical"; key: string; titleVi: string; detailVi: string; titleEn: string; detailEn: string }, now: number): boolean {
  try {
    const dir = join(dataDir, "alerts", "pending");
    mkdirSync(dir, { recursive: true });
    // The counter keeps two alerts written in the same millisecond apart.
    const name = `${new Date(now).toISOString().replace(/[-:.]/g, "")}-${process.pid}-${++seq}-${a.key.replace(/[^a-z0-9-]/gi, "-")}.json`;
    writeFileSync(join(dir, `${name}.tmp`), JSON.stringify({ ...a, at: new Date(now).toISOString() }));
    renameSync(join(dir, `${name}.tmp`), join(dir, name));
    return true;
  } catch {
    return false;
  }
}
