import { describe, expect, it, vi } from "vitest";
import { systemClock } from "./clock.js";

describe("systemClock", () => {
  it("returns the current time", () => {
    const before = Date.now();
    const t = systemClock.now().getTime();
    expect(t).toBeGreaterThanOrEqual(before);
    expect(t).toBeLessThanOrEqual(Date.now());
  });

  it("sleeps and fires timers, and a cancelled timer never fires", async () => {
    vi.useFakeTimers();
    try {
      const fired = vi.fn();
      const cancelled = vi.fn();
      systemClock.setTimer(new Date(Date.now() + 1000), fired);
      systemClock.setTimer(new Date(Date.now() + 1000), cancelled)();
      const slept = systemClock.sleep(500);
      await vi.advanceTimersByTimeAsync(500);
      await slept;
      expect(fired).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(500);
      expect(fired).toHaveBeenCalledTimes(1);
      expect(cancelled).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("fires immediately for a time in the past and waits across the 32-bit timeout limit", async () => {
    vi.useFakeTimers();
    try {
      const past = vi.fn();
      systemClock.setTimer(new Date(Date.now() - 1), past);
      expect(past).toHaveBeenCalledTimes(1);
      const far = vi.fn();
      systemClock.setTimer(new Date(Date.now() + 40 * 86_400_000), far);
      await vi.advanceTimersByTimeAsync(39 * 86_400_000);
      expect(far).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(86_400_000);
      expect(far).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
