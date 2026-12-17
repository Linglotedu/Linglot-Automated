import { describe, expect, it } from "vitest";
import { TakeoverGuard } from "./takeover.js";

const t = (min: number): Date => new Date(Date.UTC(2026, 11, 18, 3, 0, 0) + min * 60_000);

describe("TakeoverGuard", () => {
  it("stops when 3000 then 3003 arrive within 10 minutes", () => {
    const g = new TakeoverGuard();
    expect(g.onClose(3000, t(0))).toBe("retry");
    expect(g.onClose(3003, t(4))).toBe("stop");
  });

  it("retries when the second takeover code comes after 11 minutes", () => {
    const g = new TakeoverGuard();
    expect(g.onClose(3000, t(0))).toBe("retry");
    expect(g.onClose(3000, t(11))).toBe("retry");
  });

  it("counts the window from the previous takeover, so a third one soon after the second stops", () => {
    const g = new TakeoverGuard();
    g.onClose(3000, t(0));
    g.onClose(3000, t(11));
    expect(g.onClose(3003, t(15))).toBe("stop");
  });

  it("ignores ordinary close codes and does not let them reset the window", () => {
    const g = new TakeoverGuard();
    expect(g.onClose(3000, t(0))).toBe("retry");
    expect(g.onClose(1006, t(2))).toBe("retry");
    expect(g.onClose(1000, t(3))).toBe("retry");
    expect(g.onClose(3003, t(5))).toBe("stop");
  });

  it("treats exactly 10 minutes as inside the window", () => {
    const g = new TakeoverGuard();
    g.onClose(3000, t(0));
    expect(g.onClose(3000, t(10))).toBe("stop");
  });
});
