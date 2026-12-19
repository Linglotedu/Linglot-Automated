import { describe, expect, it } from "vitest";
import { runPhase2Month, summaryPhase2Vi } from "../src/simulation/phase2-month.js";

describe("the Phase 2 month", () => {
  it(
    "tracks work, excuses, a dispute, an angry parent, a GV who never approves the stats and a Saturday restart over four weeks",
    async () => {
      const report = await runPhase2Month({ weeks: 4 });
      const failed = report.checks.filter((c) => !c.ok).map((c) => `${c.id}: ${c.nameVi} (${c.detail})`);
      expect(failed).toEqual([]);
      expect(report.checks.length).toBeGreaterThanOrEqual(15);
      expect(summaryPhase2Vi(report)).toMatch(/Kết quả: ĐẠT/);
    },
    // About eight minutes alone on Windows.
    1_500_000,
  );
});
