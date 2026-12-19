import { describe, expect, it } from "vitest";
import { runPhase1Weeks, summaryPhase1Vi } from "../src/simulation/phase1-weeks.js";

describe("the Phase 1 weeks (short form)", () => {
  it(
    "sets classes up by command, watches lesson links, calls the meeting, posts only the approved plan and reminds once",
    async () => {
      const report = await runPhase1Weeks({ weeks: 2 });
      const failed = report.checks.filter((c) => !c.ok).map((c) => `${c.id}: ${c.nameVi} (${c.detail})`);
      expect(failed).toEqual([]);
      expect(report.checks.length).toBeGreaterThanOrEqual(10);
      expect(summaryPhase1Vi(report)).toMatch(/Kết quả: ĐẠT/);
    },
    // About two and a half minutes alone on Windows.
    480_000,
  );
});
