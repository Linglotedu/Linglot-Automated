import type { Clock } from "@linglot/core";

type BreakerOptions = { failures: number; windowMs: number; openMs: number };

const DEFAULT_BREAKER: BreakerOptions = { failures: 3, windowMs: 5 * 60_000, openMs: 10 * 60_000 };

type State = { failures: number[]; openUntil: number; halfOpen: boolean; trialTaken: boolean };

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
    if (!s) return false;
    if (s.openUntil !== 0) {
      if (this.clock.now().getTime() < s.openUntil) return true;
      s.openUntil = 0;
      s.failures = [];
      s.halfOpen = true;
    }
    return s.halfOpen && s.trialTaken;
  }

  /** Call right before using the provider: false if it is open, or if its one trial call is already out. */
  tryAcquire(name: string): boolean {
    if (this.isOpen(name)) return false;
    const s = this.states.get(name);
    if (s?.halfOpen) s.trialTaken = true;
    return true;
  }

  /** The one trial call said nothing about the provider: the next call may be the trial. */
  releaseTrial(name: string): void {
    const s = this.states.get(name);
    if (s?.halfOpen) s.trialTaken = false;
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
    s.trialTaken = false;
  }

  recordSuccess(name: string): void {
    this.states.delete(name);
  }

  private state(name: string): State {
    let s = this.states.get(name);
    if (!s) {
      s = { failures: [], openUntil: 0, halfOpen: false, trialTaken: false };
      this.states.set(name, s);
    }
    return s;
  }
}
