import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Clock } from "../time/clock.js";

/** Zalo answered repeated sign-ins with HTTP 429 once: at most one fresh sign-in per 2 minutes and 5 per hour. */
export const SIGN_IN_GAP_MS = 2 * 60_000;
export const SIGN_IN_PER_HOUR = 5;
const HOUR = 60 * 60_000;

/** `data/zalo/sign-ins.json`: when fresh QR sign-ins started (the channel and the admin page read the same file). */
export const signInLimitFile = (dataDir: string): string => join(dataDir, "zalo", "sign-ins.json");

/** `data/zalo/session-tries.json`: the "Đăng nhập lại" tries with the saved session (one per 2 minutes, no hourly cap). */
export const sessionTryLimitFile = (dataDir: string): string => join(dataDir, "zalo", "session-tries.json");

/**
 * Counts fresh QR sign-ins (the channel's own and the admin page's "Đăng nhập lại") in a file, so the limit holds
 * across restarts of the bot. Every call reads the file: two instances on one file agree.
 */
export class SignInLimit {
  /** `perHour` defaults to 5; the saved-session tries pass `Infinity` (only the 2-minute gap applies). */
  constructor(private readonly o: { file: string; clock: Pick<Clock, "now">; perHour?: number }) {}

  /** When the next sign-in is allowed (undefined: now), and how many are left in the current hour. */
  state(): { nextAt?: Date; left: number } {
    const now = this.o.clock.now().getTime();
    const times = this.read(now);
    const perHour = this.o.perHour ?? SIGN_IN_PER_HOUR;
    const left = perHour === Infinity ? Infinity : perHour - times.length;
    const last = times.at(-1);
    const gapUntil = last === undefined ? 0 : last + SIGN_IN_GAP_MS;
    const hourUntil = left > 0 ? 0 : (times[0] ?? now) + HOUR;
    const until = Math.max(gapUntil, hourUntil);
    return { left: Math.max(0, left), ...(until > now ? { nextAt: new Date(until) } : {}) };
  }

  record(): void {
    const now = this.o.clock.now().getTime();
    const times = [...this.read(now), now];
    mkdirSync(dirname(this.o.file), { recursive: true });
    const tmp = `${this.o.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(times.map((t) => new Date(t).toISOString())));
    renameSync(tmp, this.o.file);
  }

  /** The sign-ins of the last hour, oldest first. A missing or damaged file counts as none. */
  private read(now: number): number[] {
    try {
      const raw = JSON.parse(readFileSync(this.o.file, "utf8")) as unknown;
      if (!Array.isArray(raw)) return [];
      return raw
        .map((x) => (typeof x === "string" ? Date.parse(x) : Number.NaN))
        .filter((t) => Number.isFinite(t) && now - t < HOUR && t <= now)
        .sort((a, b) => a - b);
    } catch {
      return [];
    }
  }
}
