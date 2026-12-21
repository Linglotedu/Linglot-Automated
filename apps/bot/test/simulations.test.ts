import { describe, expect, it } from "vitest";
import { runDay, summaryVi } from "../src/simulation/day.js";
import { runPilotWeek } from "../src/simulation/pilot-week.js";

const failed = (r: { checks: { ok: boolean; nameVi: string; detailVi: string }[] }): string[] => r.checks.filter((c) => !c.ok).map((c) => `${c.nameVi} (${c.detailVi})`);

describe("the whole bot on the fake channel", () => {
  it("runs one day: groups confirmed by message, an announcement over a restart, one question message", async () => {
    const report = await runDay();
    expect(failed(report)).toEqual([]);
    expect(report.familySent).toBe(6);
    expect(summaryVi("Một ngày", report)).toMatch(/Kết quả: ĐẠT/);
  }, 60_000);

  it("runs the pilot week of one class", async () => {
    expect(failed(await runPilotWeek())).toEqual([]);
  }, 120_000);
});
