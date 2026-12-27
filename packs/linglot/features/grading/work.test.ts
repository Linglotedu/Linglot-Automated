import { describe, expect, it } from "vitest";
import type { Graded } from "../../src/domain/scoring.js";
import { slipsLine } from "./work.js";

/** Answers that stand under the wrong number: said to the teachers, counted as they are. Invented. */

const at = (exercise: string, item: string, answer: string, key: string, verdict: Graded["verdict"] = answer === key ? "right" : "wrong"): Graded => ({ exercise, item, answer, key, verdict });

describe("an answer under the wrong number", () => {
  it("is named when it is the key of a question beside it that was left empty, also behind an arrow or inside a longer key", () => {
    const items = [at("4", "2", "where is the key -> where the key is", "where he lived"), at("4", "3", "", "She forgot where the key is."), at("4", "4", "how I could", "how I could")];
    expect(slipsLine([{ page: 58, items }])).toEqual({ vi: "Bài 4 câu 2 giống đáp án câu 3", en: "Exercise 4 item 2 is like the key of item 3" });
    expect(slipsLine([{ page: 57, items: [] }, { page: 58, items }]).vi).toBe("Trang 58 bài 4 câu 2 giống đáp án câu 3");
  });

  it("names a whole row that moved up by one, three at most", () => {
    const keys = ["he fed the ducks", "she closed the gate", "they lost the map", "we cleaned the boat", "you broke the vase"];
    const items = keys.map((k, i) => at("2", String(i + 1), keys[i + 1] ?? "", k));
    expect(slipsLine([{ items }]).vi).toBe("Bài 2 câu 1 giống đáp án câu 2; bài 2 câu 2 giống đáp án câu 3; bài 2 câu 3 giống đáp án câu 4 (và 1 câu nữa)");
  });

  it("says nothing of a letter, a word from a list, a question answered rightly, another exercise, or a wrong answer like its own key", () => {
    const silent = [
      [at("1", "1", "b", "a"), at("1", "2", "", "b")],
      [at("1", "1", "went", "saw"), at("1", "2", "", "went")],
      [at("1", "1", "he fed the ducks", "she closed the gate"), at("1", "2", "he fed the ducks", "he fed the ducks")],
      [at("1", "1", "he fed the ducks", "she closed the gate"), at("2", "1", "", "he fed the ducks")],
      [at("1", "1", "he asked me to wait", "he asked me to wait outside"), at("1", "2", "", "then he asked me to wait")],
    ];
    for (const items of silent) expect(slipsLine([{ items }])).toEqual({ vi: "", en: "" });
  });
});
