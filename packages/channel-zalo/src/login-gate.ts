import type { Clock } from "@linglot/core";

/** A login with no sign of progress for this long is hung: only a fresh process ends a hung zca-js request. */
export const LOGIN_STUCK_MS = 10 * 60_000;

/**
 * At most ONE zca-js login call at a time, of any kind: `login(saved)`, `loginQR` (and the `loginCookie` it runs
 * after the phone confirms). The slot is freed only when zca-js's own promise settles: never by an abort, a timeout
 * or a stop, because zca-js may ignore those and keep a request running. While busy, callers get "busy". A login
 * that shows no progress (`touch`) for `LOGIN_STUCK_MS` calls `onStuck` once.
 */
export class LoginGate {
  private current: Promise<unknown> | undefined;
  private cancelStuck: (() => void) | undefined;
  private waiters: (() => void)[] = [];

  constructor(private readonly clock: Pick<Clock, "now" | "setTimer">, private readonly onStuck: () => void, private readonly stuckMs = LOGIN_STUCK_MS) {}

  get busy(): boolean {
    return this.current !== undefined;
  }

  /** Starts `start()` when the gate is free; "busy" (and nothing started) otherwise. */
  run<T>(start: () => Promise<T>): Promise<T> | "busy" {
    if (this.current !== undefined) return "busy";
    const p = start();
    this.current = p;
    this.touch();
    const free = (): void => {
      if (this.current !== p) return;
      this.current = undefined;
      this.cancelStuck?.();
      this.cancelStuck = undefined;
      for (const w of this.waiters.splice(0)) w();
    };
    p.then(free, free);
    return p;
  }

  /** The running login made progress (a QR event): the stuck clock starts again. */
  touch(): void {
    if (this.current === undefined) return;
    const p = this.current;
    this.cancelStuck?.();
    this.cancelStuck = this.clock.setTimer(new Date(this.clock.now().getTime() + this.stuckMs), () => {
      this.cancelStuck = undefined;
      if (this.current === p) this.onStuck();
    });
  }

  /** Resolves when no login runs (at once when free). */
  whenFree(): Promise<void> {
    if (this.current === undefined) return Promise.resolve();
    return new Promise((resolve) => this.waiters.push(resolve));
  }
}
