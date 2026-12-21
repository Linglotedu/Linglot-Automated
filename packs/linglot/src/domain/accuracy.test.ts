import { describe, expect, it } from "vitest";
import { accuracyLine, agreementOf, botGradedItems, type AgreementGrading, type EvalResult } from "./accuracy.js";
import type { Disagreement } from "./gradings.js";

/** The agreement maths on a fixed list (Phase 3 plan, Task 9): items the teachers left ÷ items graded. */

const at = new Date("2026-12-20T03:00:00Z");
const d = (gradingId: string, o: Partial<Disagreement>): Disagreement => ({ gradingId, classId: "B2.2", level: "B2", kind: "item", pageIndex: 0, exercise: "1", item: "1", by: "gv-co-lan", at, ...o });

const GRADINGS: AgreementGrading[] = [
  { id: "g1", level: "B2", itemsGraded: 10 },
  { id: "g2", level: "B2", itemsGraded: 10 },
  { id: "g3", level: "B2", itemsGraded: 0 },
  { id: "g4", level: "B1", itemsGraded: 4 },
  { id: "g5", level: "B1", itemsGraded: 0 },
];
const DISAGREEMENTS: Disagreement[] = [
  d("g1", { item: "1", botVerdict: "right", gvVerdict: "wrong" }),
  // The bot was unsure: that was never its verdict, so it does not lower item agreement.
  d("g1", { item: "2", botVerdict: "unsure", gvVerdict: "right" }),
  d("g2", { item: "3", botVerdict: "wrong", gvVerdict: "right" }),
  d("g2", { item: "4", botVerdict: "wrong", gvVerdict: "right" }),
  // A score of the GV's own is not an item.
  d("g2", { kind: "score", exercise: "", item: "", scoreDelta: 1 }),
  // A grading outside the window is ignored.
  d("gx", { item: "1", botVerdict: "right", gvVerdict: "wrong" }),
];

describe("agreementOf", () => {
  it("counts items the teachers left as graded, per level", () => {
    const [b1, b2] = agreementOf(GRADINGS, DISAGREEMENTS);
    expect(b2).toMatchObject({ level: "B2", gradings: 3, items: 20, itemsKept: 17, itemAgreement: 0.85 });
    expect(b1).toMatchObject({ level: "B1", gradings: 2, items: 4, itemsKept: 4, itemAgreement: 1 });
  });

  it("has no agreement where nothing was graded", () => {
    const [a] = agreementOf([{ id: "g", level: "C1", itemsGraded: 0 }], []);
    expect(a?.itemAgreement).toBeUndefined();
  });

  it("reads the bot's first verdicts, not the teacher's", () => {
    const items = [
      { exercise: "1", item: "1", answer: "a", verdict: "right" as const },
      { exercise: "1", item: "2", answer: "b", verdict: "right" as const, bot: "wrong" as const, by: "gv" },
      { exercise: "1", item: "3", answer: "c", verdict: "wrong" as const, bot: "unsure" as const, by: "gv" },
      { exercise: "1", item: "4", answer: "", verdict: "excluded" as const },
    ];
    expect(botGradedItems({ pages: [{ page: 24, hash: "h", path: "p", items }] })).toBe(2);
  });
});

describe("a level's line", () => {
  it("shows the teachers' agreement and the eval set's result, numbers only, and holds nothing back", () => {
    const r: EvalResult = { level: "B2", pages: 12, items: 120, itemsAgreed: 110, runAt: at };
    const [, b2] = agreementOf(GRADINGS, DISAGREEMENTS);
    expect(accuracyLine("B2", b2, r)).toEqual({
      vi: "B2: 4 tuần qua thầy cô giữ nguyên 85,0 % số câu đã chấm (20 câu); bộ chấm thử khớp 91,6 % số câu (12 trang, ngày 20/12).",
      en: "B2: the teachers kept 85.0 % of the item verdicts in the last four weeks (20 items); eval set: 91.6 % of items agreed (12 pages, on 20/12).",
    });
    expect(accuracyLine("B2", undefined, undefined).vi).toBe("B2: 4 tuần qua chưa có bài nào gửi thầy cô.");
  });
});
