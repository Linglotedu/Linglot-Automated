import type { Clock } from "@linglot/core";

export type BreakerOptions = { failures: number; windowMs: number; openMs: number };

export const DEFAULT_BREAKER: BreakerOptions = { failures: 3, windowMs: 5 * 60_000, openMs: 10 * 60_000 };

type State = { failures: number[]; openUntil: number; halfOpen: boolean };

/**
 * Per-provider circuit breaker. `failures` failures within `windowMs` open it for `openMs`; after that
 * one trial call is let through, and one more failure re-opens it at once.
 */
export class Breaker {
  private readonly states = new Map<string, State>();

  constructor(
    private readonly clock: Pick<Clock, "now">,
    private readonly opts: BreakerOptions = DEFAULT_BREAKER,
  ) {}

  isOpen(name: string): boolean {
    const s = this.states.get(name);
    if (!s || s.openUntil === 0) return false;
    if (this.clock.now().getTime() < s.openUntil) return true;
    s.openUntil = 0;
    s.failures = [];
    s.halfOpen = true;
    return false;
  }

  recordFailure(name: string): void {
    const now = this.clock.now().getTime();
    const s = this.state(name);
    s.failures = s.failures.filter((t) => now - t < this.opts.windowMs);
    s.failures.push(now);
    if (s.halfOpen || s.failures.length >= this.opts.failures) {
      s.openUntil = now + this.opts.openMs;
      s.halfOpen = false;
    }
  }

  recordSuccess(name: string): void {
    this.states.delete(name);
  }

  private state(name: string): State {
    let s = this.states.get(name);
    if (!s) {
      s = { failures: [], openUntil: 0, halfOpen: false };
      this.states.set(name, s);
    }
    return s;
  }
}
