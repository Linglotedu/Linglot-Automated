import { describe, expect, it } from "vitest";
import { FakeClock } from "./fake-clock.js";

describe("FakeClock", () => {
  it("moves now() only when advanced or set", async () => {
    const clock = new FakeClock(new Date("2026-12-18T00:00:00Z"));
    expect(clock.now().toISOString()).toBe("2026-12-18T00:00:00.000Z");
    await clock.advance(90_000);
    expect(clock.now().toISOString()).toBe("2026-12-18T00:01:30.000Z");
    await clock.set(new Date("2026-12-19T00:00:00Z"));
    expect(clock.now().toISOString()).toBe("2026-12-19T00:00:00.000Z");
  });

  it("fires timers in time order and shows each timer's own time while it runs", async () => {
    const clock = new FakeClock(new Date("2026-12-18T00:00:00Z"));
    const seen: string[] = [];
    clock.setTimer(new Date("2026-12-18T00:00:30Z"), () => {
      seen.push(`b ${clock.now().getUTCSeconds()}`);
    });
    clock.setTimer(new Date("2026-12-18T00:00:10Z"), () => {
      seen.push(`a ${clock.now().getUTCSeconds()}`);
    });
    clock.setTimer(new Date("2026-12-18T00:05:00Z"), () => {
      seen.push("late");
    });
    await clock.advance(60_000);
    expect(seen).toEqual(["a 10", "b 30"]);
    expect(clock.now().getUTCMinutes()).toBe(1);
  });

  it("waits for an async timer before running the next, and runs timers set by timers", async () => {
    const clock = new FakeClock(new Date("2026-12-18T00:00:00Z"));
    const seen: string[] = [];
    clock.setTimer(new Date("2026-12-18T00:00:10Z"), async () => {
      seen.push("a start");
      await Promise.resolve();
      await Promise.resolve();
      seen.push("a end");
      clock.setTimer(new Date("2026-12-18T00:00:15Z"), () => {
      seen.push("c");
    });
    });
    clock.setTimer(new Date("2026-12-18T00:00:20Z"), () => {
      seen.push("b");
    });
    await clock.advance(30_000);
    expect(seen).toEqual(["a start", "a end", "c", "b"]);
  });

  it("does not fire a cancelled timer, and fires a past-due timer at once", async () => {
    const clock = new FakeClock(new Date("2026-12-18T00:00:00Z"));
    let fired = 0;
    const cancel = clock.setTimer(new Date("2026-12-18T00:00:10Z"), () => {
      fired++;
    });
    cancel();
    await clock.advance(20_000);
    expect(fired).toBe(0);
    clock.setTimer(new Date("2026-12-18T00:00:00Z"), () => {
      fired++;
    });
    expect(fired).toBe(1);
  });

  it("keeps firing a sleep loop whose work between sleeps takes several ticks", async () => {
    const clock = new FakeClock(new Date("2026-12-18T00:00:00Z"));
    let runs = 0;
    const loop = async (): Promise<void> => {
      for (;;) {
        await clock.sleep(1000);
        runs++;
        for (let i = 0; i < 3; i++) await new Promise<void>((resolve) => setImmediate(resolve));
        await Promise.resolve();
      }
    };
    void loop();
    await clock.advance(10_000);
    expect(runs).toBe(10);
  });

  it("reports a rejection from a past-due async timer on the next advance", async () => {
    const clock = new FakeClock(new Date("2026-12-18T00:00:00Z"));
    clock.setTimer(new Date("2026-12-17T00:00:00Z"), () => Promise.reject(new Error("hỏng")));
    await expect(clock.advance(1)).rejects.toThrow("hỏng");
  });

  it("resolves sleep when time reaches it", async () => {
    const clock = new FakeClock(new Date("2026-12-18T00:00:00Z"));
    let done = false;
    const slept = clock.sleep(5000).then(() => {
      done = true;
    });
    await clock.advance(4999);
    await Promise.resolve();
    expect(done).toBe(false);
    await clock.advance(1);
    await slept;
    expect(done).toBe(true);
  });
});
