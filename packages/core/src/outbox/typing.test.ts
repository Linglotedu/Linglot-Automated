import { describe, expect, it } from "vitest";
import { TypingIndicator } from "./typing.js";

/** A clock with timers that run when `advance` passes them. */
function clockAt(start: number) {
  let now = start;
  let timers: { at: number; fn: () => void }[] = [];
  return {
    now: () => new Date(now),
    setTimer: (at: Date, fn: () => void) => {
      const t = { at: at.getTime(), fn };
      timers.push(t);
      return () => void (timers = timers.filter((x) => x !== t));
    },
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers = timers.filter((t) => t !== due);
        now = due.at;
        due.fn();
      }
      now = end;
    },
    pending: () => timers.length,
  };
}

function setup(o: { allowed?: boolean; fail?: "reject" | "throw" } = {}) {
  const clock = clockAt(Date.UTC(2026, 11, 21, 3, 0));
  const shown: string[] = [];
  const logs: string[] = [];
  const channel = {
    typing: (threadId: string) => {
      if (o.fail === "throw") throw new Error("socket closed");
      if (o.fail === "reject") return Promise.reject(new Error("Zalo said no"));
      shown.push(threadId);
      return Promise.resolve();
    },
  };
  const t = new TypingIndicator({ channel, allowed: () => o.allowed ?? true, clock, log: { info: (_o: unknown, m?: string) => void logs.push(m ?? "") }, refreshMs: 4000, maxMs: 30_000 });
  return { t, clock, shown, logs };
}

describe("TypingIndicator", () => {
  it("shows the bubble at once and refreshes it every few seconds until stopped", () => {
    const { t, clock, shown } = setup();
    const stop = t.start("g1", "group");
    expect(shown).toEqual(["g1"]);
    clock.advance(9000);
    expect(shown).toEqual(["g1", "g1", "g1"]);
    stop();
    clock.advance(20_000);
    expect(shown).toHaveLength(3);
    expect(clock.pending()).toBe(0);
  });

  it("sends at most one event per thread every few seconds, however many replies start", () => {
    const { t, clock, shown } = setup();
    t.start("g1", "group")();
    t.start("g1", "group")();
    t.start("g2", "group")();
    expect(shown).toEqual(["g1", "g2"]);
    clock.advance(4000);
    t.start("g1", "group")();
    expect(shown).toEqual(["g1", "g2", "g1"]);
  });

  it("gives up after the longest wait even when nobody stops it", () => {
    const { t, clock, shown } = setup();
    t.start("g1", "group");
    clock.advance(120_000);
    expect(shown.length).toBeLessThanOrEqual(8);
    expect(clock.pending()).toBe(0);
  });

  it("shows nothing where a reply could not go out now", () => {
    const { t, shown } = setup({ allowed: false });
    t.start("g1", "group")();
    expect(shown).toEqual([]);
  });

  it("never throws and never retries when the channel fails", async () => {
    for (const fail of ["reject", "throw"] as const) {
      const { t, clock, logs } = setup({ fail });
      expect(() => t.start("g1", "group")()).not.toThrow();
      await Promise.resolve();
      clock.advance(3000);
      expect(logs).toEqual(["typing indicator not shown"]);
    }
  });

  it("does nothing on a channel without a typing bubble", () => {
    const clock = clockAt(0);
    const t = new TypingIndicator({ channel: {}, allowed: () => true, clock, log: { info: () => undefined } });
    t.start("g1", "group")();
    expect(clock.pending()).toBe(0);
  });
});
