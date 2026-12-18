import type { Clock } from "@linglot/core";

/** Zalo answered repeated sign-ins with HTTP 429 once: at most one fresh sign-in per 2 minutes and 5 per hour. */
export const SIGN_IN_GAP_MS = 2 * 60_000;
export const SIGN_IN_PER_HOUR = 5;
const HOUR = 60 * 60_000;

/** Counts the "Đăng nhập lại" presses of this admin server (a restart of the bot is itself one sign-in). */
export class SignInLimit {
  private times: number[] = [];

  constructor(private readonly clock: Pick<Clock, "now">) {}

  /** When the next press is allowed (undefined: now), and how many presses are left in the current hour. */
  state(): { nextAt?: Date; left: number } {
    const now = this.clock.now().getTime();
    this.times = this.times.filter((t) => now - t < HOUR);
    const left = SIGN_IN_PER_HOUR - this.times.length;
    const last = this.times.at(-1);
    const gapUntil = last === undefined ? 0 : last + SIGN_IN_GAP_MS;
    const hourUntil = left > 0 ? 0 : (this.times[0] ?? now) + HOUR;
    const until = Math.max(gapUntil, hourUntil);
    return { left: Math.max(0, left), ...(until > now ? { nextAt: new Date(until) } : {}) };
  }

  record(): void {
    this.times.push(this.clock.now().getTime());
  }
}
