import { describe, expect, it } from "vitest";
import { runPhase0Week, summaryVi } from "../src/simulation/phase0-week.js";

describe("the Phase 0 week", () => {
  it(
    "runs seven simulated days safely: sync, a broadcast over a restart, a rename and a removal, a day without AI, two takeovers",
    async () => {
      const report = await runPhase0Week();
      const failed = report.checks.filter((c) => !c.ok).map((c) => `day ${c.day}: ${c.nameVi} (${c.detailVi})`);
      expect(failed).toEqual([]);
      // every day of the week and the whole-week rules were checked
      expect(new Set(report.checks.map((c) => c.day))).toEqual(new Set([0, 1, 2, 3, 4, 5, 6, 7]));
      expect(report.checks.filter((c) => c.day === 0)).toHaveLength(6);
      // the six approved sends of Tuesday and the one of Wednesday reached family groups; nothing else did
      expect(report.familySent).toBe(21);
      expect(report.ok).toBe(true);
      expect(summaryVi(report)).toMatch(/Kết quả: ĐẠT/);
    },
    // About a minute alone; under the whole suite's parallel load on Windows it went past 120 s once the pack grew.
    480_000,
  );
});
