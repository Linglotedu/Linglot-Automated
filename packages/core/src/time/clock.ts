export interface Clock {
  now(): Date;
  sleep(ms: number): Promise<void>;
  /** Runs `fn` once at `at`. Returns a function that cancels the timer. */
  setTimer(at: Date, fn: () => void): () => void;
}

/** setTimeout cannot wait longer than this (a signed 32-bit integer of milliseconds). */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

export const systemClock: Clock = {
  now: () => new Date(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  setTimer(at, fn) {
    let handle: NodeJS.Timeout | undefined;
    let cancelled = false;
    const arm = (): void => {
      const remaining = at.getTime() - Date.now();
      if (remaining <= 0) {
        handle = undefined;
        fn();
        return;
      }
      handle = setTimeout(arm, Math.min(remaining, MAX_TIMEOUT_MS));
    };
    arm();
    return () => {
      if (cancelled) return;
      cancelled = true;
      if (handle !== undefined) clearTimeout(handle);
    };
  },
};
