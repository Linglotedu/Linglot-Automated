import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

/** The date in Vietnam (UTC+7, no DST) as YYYY-MM-DD, whatever the machine's time zone. */
export function vnDate(ms: number): string {
  return new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10);
}

export type LogFn = (message: string) => void;

/** Appends one line per call to `<dataDir>/logs/launcher-YYYY-MM-DD.log` (VN date). Never throws; callers pass no secrets. */
export function dailyLog(dataDir: string, now: () => number = Date.now): LogFn {
  return (message) => {
    try {
      const dir = join(dataDir, "logs");
      mkdirSync(dir, { recursive: true });
      const t = now();
      appendFileSync(join(dir, `launcher-${vnDate(t)}.log`), `${new Date(t).toISOString()} ${message.replace(/[\r\n]+/g, " ")}\n`, "utf8");
    } catch {
      // logging must never take the launcher down
    }
  };
}
