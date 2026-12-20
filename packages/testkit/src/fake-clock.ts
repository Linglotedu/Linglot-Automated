import type { Clock } from "@linglot/core";

type Timer = { at: number; seq: number; fn: () => void | Promise<void> };

/** A clock that only moves when the test says so. Timers fire in time order as it moves. */
export class FakeClock implements Clock {
  private current: number;
  private seq = 0;
  private timers: Timer[] = [];
  private deferredError: { error: unknown } | undefined;

  constructor(start: Date) {
    this.current = start.getTime();
  }

  now(): Date {
    return new Date(this.current);
  }

  sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.setTimer(new Date(this.current + ms), resolve);
    });
  }

  setTimer(at: Date, fn: () => void | Promise<void>): () => void {
    if (at.getTime() <= this.current) {
      Promise.resolve(fn()).catch((error: unknown) => {
        this.deferredError ??= { error };
      });
      return () => {};
    }
    const timer: Timer = { at: at.getTime(), seq: this.seq++, fn };
    this.timers.push(timer);
    return () => {
      this.timers = this.timers.filter((t) => t !== timer);
    };
  }

  /** Moves time forward, running each due timer (and waiting for it to finish) in time order. */
  async advance(ms: number): Promise<void> {
    await this.moveTo(this.current + ms);
  }

  /**
   * Moves straight to the new time, then runs each timer that fell due once, at that time: what a computer does when it wakes
   * from sleep. A simulation uses it to pass quiet stretches without running every minute job of every minute.
   */
  async leap(ms: number): Promise<void> {
    this.current += ms;
    await this.moveTo(this.current);
  }

  /** Sets the time. Moving forward fires due timers; moving back only changes the reading. */
  async set(d: Date): Promise<void> {
    if (d.getTime() >= this.current) await this.moveTo(d.getTime());
    else this.current = d.getTime();
  }

  /** Lets work that is already under way (promises, I/O wrapped in promises) register follow-on timers. */
  private async settle(): Promise<void> {
    let quiet = 0;
    for (let i = 0; i < 100 && quiet < 5; i++) {
      const before = this.seq;
      await new Promise<void>((resolve) => setImmediate(resolve));
      quiet = this.seq === before ? quiet + 1 : 0;
    }
  }

  private async moveTo(target: number): Promise<void> {
    for (;;) {
      await this.settle();
      if (this.deferredError) {
        const { error } = this.deferredError;
        this.deferredError = undefined;
        throw error;
      }
      const due = this.timers.filter((t) => t.at <= target).sort((a, b) => a.at - b.at || a.seq - b.seq)[0];
      if (due === undefined) break;
      this.timers = this.timers.filter((t) => t !== due);
      this.current = Math.max(this.current, due.at);
      await due.fn();
    }
    this.current = Math.max(this.current, target);
  }
}
