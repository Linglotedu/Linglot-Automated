import { describe, expect, it } from "vitest";
import { runPhase3Weeks, summaryPhase3Vi } from "../src/simulation/phase3-weeks.js";

describe("the Phase 3 weeks", () => {
  it(
    "grades two classes on one book for two weeks: a key by photo, an unsure page, a correction, a restart at Sunday 08:01, a late batch, a dispute, the budget running out",
    async () => {
      const report = await runPhase3Weeks({ weeks: 2 });
      const failed = report.checks.filter((c) => !c.ok).map((c) => `${c.id}: ${c.nameVi} (${c.detail})`);
      expect(failed).toEqual([]);
      expect(report.checks.length).toBeGreaterThanOrEqual(14);
      expect(summaryPhase3Vi(report)).toMatch(/Kết quả: ĐẠT/);
    },
    900_000,
  );
});
