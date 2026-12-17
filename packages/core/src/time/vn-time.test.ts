import { describe, expect, it } from "vitest";
import { inQuietHours, isoWeekVn, nextVnTime, vnDate, vnParts } from "./vn-time.js";

describe("test environment", () => {
  it("runs in the requested machine time zone", () => {
    const expected: Record<string, number> = { UTC: 0, "Asia/Ho_Chi_Minh": -420, "America/New_York": 300 };
    const tz = process.env["TZ"] ?? "";
    expect(expected).toHaveProperty(tz);
    expect(new Date("2026-12-18T12:00:00Z").getTimezoneOffset()).toBe(expected[tz]);
  });
});

describe("vnParts / vnDate", () => {
  it("reads Vietnam wall-clock parts", () => {
    expect(vnParts(new Date("2026-12-20T17:30:00Z"))).toEqual({ y: 2026, m: 12, d: 21, hh: 0, mm: 30, weekday: 1 });
  });
  it("numbers Sunday 7 and Monday 1", () => {
    expect(vnParts(vnDate(2026, 12, 20, 12)).weekday).toBe(7);
    expect(vnParts(vnDate(2026, 12, 21, 12)).weekday).toBe(1);
  });
  it("round-trips through vnDate", () => {
    expect(vnParts(vnDate(2027, 3, 5, 23, 59))).toMatchObject({ y: 2027, m: 3, d: 5, hh: 23, mm: 59 });
    expect(vnDate(2026, 12, 18, 7, 0).toISOString()).toBe("2026-12-18T00:00:00.000Z");
  });
});

describe("isoWeekVn", () => {
  it("is week 51 on 18 Dec 2026", () => {
    expect(isoWeekVn(vnDate(2026, 12, 18, 10))).toBe("2026-W51");
  });
  it("puts Monday 28 Dec 2026 (Vietnam) in week 53; 2026 starts on a Thursday so it has 53 weeks", () => {
    expect(isoWeekVn(new Date("2026-12-27T17:00:00Z"))).toBe("2026-W53");
    expect(isoWeekVn(new Date("2026-12-27T16:59:00Z"))).toBe("2026-W52"); // Sunday 27 Dec 23:59 in Vietnam
  });
  it("assigns early January days to the previous ISO year", () => {
    expect(isoWeekVn(vnDate(2027, 1, 3, 12))).toBe("2026-W53"); // Sunday
    expect(isoWeekVn(vnDate(2027, 1, 4, 0))).toBe("2027-W01"); // Monday
    expect(isoWeekVn(vnDate(2026, 1, 1, 12))).toBe("2026-W01");
  });
});

describe("inQuietHours", () => {
  it("starts at 21:30 and ends at 07:00", () => {
    expect(inQuietHours(vnDate(2026, 12, 18, 21, 30))).toBe(true);
    expect(inQuietHours(vnDate(2026, 12, 18, 21, 29))).toBe(false);
    expect(inQuietHours(vnDate(2026, 12, 18, 7, 0))).toBe(false);
    expect(inQuietHours(vnDate(2026, 12, 18, 6, 59))).toBe(true);
    expect(inQuietHours(vnDate(2026, 12, 18, 0, 0))).toBe(true);
    expect(inQuietHours(vnDate(2026, 12, 18, 12, 0))).toBe(false);
  });
  it("supports a range that does not cross midnight", () => {
    expect(inQuietHours(vnDate(2026, 12, 18, 13, 0), "12:00", "14:00")).toBe(true);
    expect(inQuietHours(vnDate(2026, 12, 18, 14, 0), "12:00", "14:00")).toBe(false);
  });
  it("rejects a malformed time", () => {
    expect(() => inQuietHours(new Date(0), "25:00")).toThrow();
  });
});

describe("nextVnTime", () => {
  it("finds the next Sunday 10:00 from Friday", () => {
    expect(nextVnTime(vnDate(2026, 12, 18, 10, 0), 7, "10:00")).toEqual(vnDate(2026, 12, 20, 10, 0));
  });
  it("is strictly after `from`: the same moment gives next week", () => {
    expect(nextVnTime(vnDate(2026, 12, 18, 10, 0), 5, "10:00")).toEqual(vnDate(2026, 12, 25, 10, 0));
  });
  it("uses today when the time is still ahead", () => {
    expect(nextVnTime(vnDate(2026, 12, 18, 9, 0), 5, "10:00")).toEqual(vnDate(2026, 12, 18, 10, 0));
  });
  it("crosses month and year ends", () => {
    expect(nextVnTime(vnDate(2026, 12, 30, 12, 0), 1, "08:15")).toEqual(vnDate(2027, 1, 4, 8, 15));
  });
  it("uses the Vietnam weekday, not the machine's", () => {
    // 17:30 UTC Sunday is already Monday 00:30 in Vietnam.
    expect(nextVnTime(new Date("2026-12-20T17:30:00Z"), 1, "07:00")).toEqual(vnDate(2026, 12, 21, 7, 0));
  });
});
