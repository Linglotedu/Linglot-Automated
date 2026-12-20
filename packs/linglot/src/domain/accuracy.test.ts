import { describe, expect, it } from "vitest";
import { accuracyLine, agreementOf, botGradedItems, evalPasses, type AgreementGrading, type EvalResult } from "./accuracy.js";
import type { Disagreement } from "./gradings.js";

/** The agreement maths on a fixed list (Phase 3 plan, Task 9): items the GV left ÷ items graded; scores within ±0.25. */

const at = new Date("2026-12-20T03:00:00Z");
const d = (gradingId: string, o: Partial<Disagreement>): Disagreement => ({ gradingId, classId: "B2.2", level: "B2", kind: "item", pageIndex: 0, exercise: "1", item: "1", by: "gv-co-lan", at, ...o });

const GRADINGS: AgreementGrading[] = [
  { id: "g1", level: "B2", itemsGraded: 10, botScore: 8, finalScore: 8 },
  { id: "g2", level: "B2", itemsGraded: 10, botScore: 6, finalScore: 7 },
  { id: "g3", level: "B2", itemsGraded: 0, botScore: 9, finalScore: 9.25, rotation: true },
  { id: "g4", level: "B1", itemsGraded: 4, botScore: 5, finalScore: 5.25 },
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
  // The rotation student's work is compared by score only.
  d("g3", { item: "1", botVerdict: "right", gvVerdict: "wrong" }),
  // A grading outside the window is ignored.
  d("gx", { item: "1", botVerdict: "right", gvVerdict: "wrong" }),
];

describe("agreementOf", () => {
  it("counts items the GV left as graded and scores within ±0.25, per level", () => {
    const [b1, b2] = agreementOf(GRADINGS, DISAGREEMENTS);
    expect(b2).toMatchObject({ level: "B2", gradings: 3, items: 20, itemsKept: 17, itemAgreement: 0.85, scored: 3, scoresAgreed: 2, meetsReviewGate: false });
    expect(b2?.scoreAgreement).toBeCloseTo(2 / 3, 10);
    expect(b1).toMatchObject({ level: "B1", gradings: 2, items: 4, itemsKept: 4, itemAgreement: 1, scored: 1, scoresAgreed: 1, scoreAgreement: 1, meetsReviewGate: true });
  });

  it("has no agreement where nothing could be compared, and never meets the gate then", () => {
    const [a] = agreementOf([{ id: "g", level: "C1", itemsGraded: 0 }], []);
    expect(a?.itemAgreement).toBeUndefined();
    expect(a?.scoreAgreement).toBeUndefined();
    expect(a?.meetsReviewGate).toBe(false);
  });

  it("puts 0.25 exactly inside and anything more outside", () => {
    const [a] = agreementOf([{ id: "a", level: "B2", itemsGraded: 1, botScore: 7.75, finalScore: 8 }, { id: "b", level: "B2", itemsGraded: 1, botScore: 7.5, finalScore: 8 }], []);
    expect(a?.scoresAgreed).toBe(1);
  });

  it("reads the bot's first verdicts, not the GV's or 'ok hết'", () => {
    const items = [
      { exercise: "1", item: "1", answer: "a", verdict: "right" as const },
      { exercise: "1", item: "2", answer: "b", verdict: "right" as const, bot: "wrong" as const, by: "gv" },
      { exercise: "1", item: "3", answer: "c", verdict: "wrong" as const, bot: "unsure" as const, by: "gv" },
      { exercise: "1", item: "4", answer: "", verdict: "excluded" as const },
    ];
    expect(botGradedItems({ pages: [{ page: 24, hash: "h", path: "p", items }] })).toBe(2);
  });
});

describe("evalPasses (the level gate)", () => {
  const r = (pages: number, items: number, itemsAgreed: number): EvalResult => ({ level: "B2", pages, items, itemsAgreed, scored: pages, scoresAgreed: pages, runAt: at });
  const gate = { evalItems: 0.95, evalPages: 30 };
  it("needs the agreement on enough pages", () => {
    expect(evalPasses(undefined, gate)).toBe(false);
    expect(evalPasses(r(29, 300, 300), gate)).toBe(false);
    expect(evalPasses(r(30, 300, 285), gate)).toBe(true);
    expect(evalPasses(r(30, 300, 284), gate)).toBe(false);
    expect(evalPasses(r(30, 0, 0), gate)).toBe(false);
  });

  it("says in the level's line why it drafts, numbers only", () => {
    const line = accuracyLine("B2", undefined, r(12, 120, 110), gate);
    expect(line.vi).toContain("đang chấm thử");
    expect(line.vi).toContain("12 trang");
    expect(line.vi).toContain("91,6 %");
    expect(line.en).toContain("drafting");
    expect(accuracyLine("B2", undefined, r(30, 300, 300), gate).vi).not.toContain("đang chấm thử");
  });
});
