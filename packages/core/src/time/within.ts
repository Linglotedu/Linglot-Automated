import type { Clock } from "./clock.js";

export const TIMED_OUT = Symbol("timed out");

/** What `work` gives, or `TIMED_OUT` once `ms` have passed on `clock`; the race also swallows a later failure of the abandoned work. */
export async function within<T>(clock: Pick<Clock, "now" | "setTimer">, ms: number, work: Promise<T>): Promise<T | typeof TIMED_OUT> {
  let cancel: (() => void) | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    cancel = clock.setTimer(new Date(clock.now().getTime() + ms), () => resolve(TIMED_OUT));
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    cancel?.();
  }
}
