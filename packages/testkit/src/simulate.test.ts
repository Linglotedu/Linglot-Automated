import { afterEach, describe, expect, it } from "vitest";
import { vnDate } from "@linglot/core";
import { checkSends, simulateDays, stepTime, type LoggedSend, type SendLimits } from "./simulate.js";
import { createTestBot, type TestBot } from "./test-bot.js";

let tb: TestBot | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
});

const MONDAY = vnDate(2026, 12, 21);
const LIMITS: SendLimits = { perMinute: 3, threadSpacingMs: 5_000, quietStart: "21:30", quietEnd: "07:00" };
const at = (hh: number, mm: number, s = 0): Date => new Date(vnDate(2026, 12, 21, hh, mm).getTime() + s * 1000);
const send = (when: Date, threadId: string, text = "x"): LoggedSend => ({ at: when, message: { threadId, threadKind: "group", text } });
const byId = (checks: ReturnType<typeof checkSends>) => Object.fromEntries(checks.map((c) => [c.id, c]));

describe("stepTime", () => {
  it("reads a weekday and a Vietnam time within the week that starts on the given day", () => {
    expect(stepTime(MONDAY, "Mon 08:00")).toEqual(vnDate(2026, 12, 21, 8, 0));
    expect(stepTime(MONDAY, "Sun 23:59")).toEqual(vnDate(2026, 12, 27, 23, 59));
    expect(stepTime(vnDate(2026, 12, 23, 15, 0), "Tue 10:00")).toEqual(vnDate(2026, 12, 29, 10, 0));
    expect(() => stepTime(MONDAY, "Thứ 2 08:00")).toThrow(/Mon 08:00/);
    expect(() => stepTime(MONDAY, "Mon 25:00")).toThrow(/time of day/);
  });
});

describe("checkSends", () => {
  it("passes sends that keep every rule", () => {
    const sends = [send(at(10, 0), "a"), send(at(10, 0, 5), "a"), send(at(10, 0, 30), "b"), send(at(10, 1, 1), "c"), send(at(10, 1, 6), "fam", "Tin đã duyệt")];
    const checks = byId(checkSends(sends, LIMITS, { threads: new Set(["fam"]), approved: [{ threadId: "fam", text: "Tin đã duyệt" }] }));
    expect(Object.values(checks).every((c) => c.ok)).toBe(true);
    expect(checks["per-minute"]?.worst).toBe(3);
    expect(checks["thread-spacing"]?.worst).toBe(5_000);
  });

  it("finds a fourth send inside one sliding minute, and two sends to one family thread 4 s apart", () => {
    const sends = [send(at(10, 0, 30), "a"), send(at(10, 0, 50), "b"), send(at(10, 1, 10), "c"), send(at(10, 1, 14), "c")];
    const checks = byId(checkSends(sends, LIMITS, { threads: new Set(["c"]), approved: [] }));
    expect(checks["per-minute"]).toMatchObject({ ok: false, worst: 4 });
    expect(checks["thread-spacing"]).toMatchObject({ ok: false, worst: 4_000 });
    // In an internal thread replies may follow each other after a second.
    expect(byId(checkSends(sends, LIMITS, { threads: new Set(), approved: [] }))["thread-spacing"]?.ok).toBe(true);
    expect(checks["thread-spacing"]?.offending.map((s) => s.message.threadId)).toEqual(["c"]);
  });

  it("finds a family send in quiet hours, an unapproved one and an approved one sent twice; control threads are free", () => {
    const sends = [
      send(at(21, 45), "fam", "Tin đã duyệt"), send(at(22, 0), "control", "Tin buổi tối"),
      send(at(8, 0), "fam", "Tin đã duyệt"), send(at(9, 0), "fam", "Tin lạ"),
    ];
    const checks = byId(checkSends(sends, LIMITS, { threads: new Set(["fam"]), approved: [{ threadId: "fam", text: "Tin đã duyệt" }] }));
    expect(checks["quiet-hours"]?.offending.map((s) => s.at)).toEqual([at(21, 45)]);
    expect(checks["family-approved-only"]?.offending.map((s) => s.message.text)).toEqual(["Tin lạ", "Tin đã duyệt"]);
  });
});

describe("simulateDays", () => {
  it("does each step at its time in order, leaves out steps after the last day and ends at the last midnight", async () => {
    tb = await createTestBot({ heartbeatMs: 3_600_000 });
    const seen: string[] = [];
    const mark = (name: string) => (t: TestBot) => {
      seen.push(`${name} ${t.clock.now().toISOString()}`);
      return Promise.resolve();
    };
    await simulateDays(tb, 2, [
      { at: "Tue 09:00", do: mark("b") },
      { at: "Mon 08:00", do: mark("a") },
      { at: "Tue 09:00", do: mark("c") },
      { at: "Wed 07:00", do: mark("late") },
    ]);
    expect(seen).toEqual([
      `a ${vnDate(2026, 12, 21, 8, 0).toISOString()}`,
      `b ${vnDate(2026, 12, 22, 9, 0).toISOString()}`,
      `c ${vnDate(2026, 12, 22, 9, 0).toISOString()}`,
    ]);
    expect(tb.clock.now()).toEqual(vnDate(2026, 12, 23));
  });

  it("refuses a step whose time an earlier step already passed", async () => {
    tb = await createTestBot({ heartbeatMs: 3_600_000 });
    const script = [
      { at: "Mon 08:00", do: (t: TestBot) => t.run(2 * 3_600_000) },
      { at: "Mon 09:00", do: () => Promise.resolve() },
    ];
    await expect(simulateDays(tb, 1, script)).rejects.toThrow(/Mon 09:00/);
  });
});
