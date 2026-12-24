import { describe, expect, it } from "vitest";
import { formatScore, matchesKey, needsJudge, normalizeAnswer, roundTenth, scoreItems, scoreOf, type ExtractedAnswer, type Graded, type KeyItem } from "./scoring.js";

const keyOf = (n: number, extra: KeyItem[] = []): { items: KeyItem[] } => ({
  items: [...Array.from({ length: n }, (_, i) => ({ exercise: "1", item: String(i + 1), answers: [`word${i + 1}`] })), ...extra],
});
const read = (item: number, answer: string, confidence = 0.95): ExtractedAnswer => ({ exercise: "1", item: String(item), answer, confidence });
const strict = { strictSpelling: true };

describe("roundTenth and formatScore", () => {
  it("rounds to 0.1, halves up", () => {
    expect(roundTenth(8.64)).toBe(8.6);
    expect(roundTenth(8.5)).toBe(8.5);
    expect(roundTenth(70 / 9)).toBe(7.8);
    expect(roundTenth(8.25)).toBe(8.3);
    expect(roundTenth(8.05)).toBe(8.1);
    expect(() => roundTenth(Number.NaN)).toThrow(RangeError);
    expect(formatScore(8.64, "vi")).toBe("8,6");
  });

  it("writes a decimal comma in Vietnamese and a point in English, never a date-like form", () => {
    expect(formatScore(8.5, "vi")).toBe("8,5");
    expect(formatScore(8.5, "en")).toBe("8.5");
    expect(formatScore(7.8, "vi")).toBe("7,8");
    expect(formatScore(9, "vi")).toBe("9");
    expect(formatScore(10, "en")).toBe("10");
  });
});

describe("matching answers", () => {
  it("ignores case, spaces, curly quotes and final punctuation", () => {
    expect(matchesKey("Went.", ["went"], strict)).toBe(true);
    expect(matchesKey("  has   gone ", ["has gone"], strict)).toBe(true);
    expect(matchesKey("“don’t”", ["don't"], strict)).toBe(true);
    expect(matchesKey("Yes , I do!", ["yes, I do"], strict)).toBe(true);
    expect(normalizeAnswer("'She's here.'")).toBe("she's here");
  });

  it("is strict about spelling unless the key lists the variant", () => {
    expect(matchesKey("wnet", ["went"], strict)).toBe(false);
    expect(matchesKey("colour", ["color"], strict)).toBe(false);
    expect(matchesKey("colour", ["color", "colour"], strict)).toBe(true);
  });

  it("allows one letter off in a long answer only when spelling is not strict", () => {
    expect(matchesKey("beautful", ["beautiful"], { strictSpelling: false })).toBe(true);
    expect(matchesKey("wnet", ["went"], { strictSpelling: false })).toBe(false);
    expect(matchesKey("", ["went"], { strictSpelling: false })).toBe(false);
  });

  it("takes any mark as the tick of a box, and a cross as the opposite where sentences are marked right or wrong", () => {
    const verdicts = (answers: string[][], wrote: string[]): string[] =>
      scoreItems({ items: answers.map((a, i) => ({ exercise: "1", item: String(i + 1), answers: a })) }, wrote.map((answer, i) => ({ exercise: "1", item: String(i + 1), answer, confidence: 1 })), strict).items.map((i) => i.verdict);
    expect(verdicts([["✓"], ["empty"], ["✓"]], ["x", "", "v"])).toEqual(["right", "right", "right"]);
    expect(verdicts([["✓", "right"], ["✗", "wrong"], ["✓", "right"], ["✗", "wrong"], ["✗", "wrong"]], ["v", "x", "x", "✓", "wrong"])).toEqual(["right", "right", "wrong", "wrong", "right"]);
    expect(verdicts([["✓"], ["I have seen it."]], ["×", "I have seen it"])).toEqual(["wrong", "right"]);
    // A right sentence among wrong ones: ticked, or left as it is.
    expect(verdicts([["✓", "right", "empty"], ["✓", "right", "empty"], ["✓", "right", "empty"]], ["", "✓", "has gone"])).toEqual(["right", "right", "wrong"]);
  });

  it("asks a model only about words that are none of the samples, never about a blank or a mere mark", () => {
    const open = { open: true, answers: ["has charged", "He has charged me."] };
    expect(["has charged", "", "✗", "has"].map((x) => needsJudge(open, x))).toEqual([false, false, false, true]);
    expect(needsJudge({ answers: ["has charged"] }, "has")).toBe(false);
  });
});

describe("scoreItems", () => {
  it("17 right of 20 is 8.5", () => {
    const answers = Array.from({ length: 20 }, (_, i) => read(i + 1, i < 17 ? `word${i + 1}` : "nope"));
    const r = scoreItems(keyOf(20), answers, strict);
    expect(r).toMatchObject({ score: 8.5, right: 17, graded: 20 });
  });

  it("7 right of 9 is 7.8", () => {
    const answers = Array.from({ length: 9 }, (_, i) => read(i + 1, i < 7 ? `Word${i + 1}.` : "x"));
    expect(scoreItems(keyOf(9), answers, strict).score).toBe(7.8);
  });

  it("never lets an unsure item lower the score", () => {
    const sure = Array.from({ length: 9 }, (_, i) => read(i + 1, `word${i + 1}`));
    const withUnsure = scoreItems(keyOf(10), [...sure, read(10, "w0rd10", 0.3)], strict);
    expect(withUnsure.score).toBe(10);
    expect(withUnsure.items[9]).toMatchObject({ verdict: "unsure", answer: "w0rd10", guess: "wrong" });
    // Not read at all: unsure too, never wrong.
    const missing = scoreItems(keyOf(10), sure, strict);
    expect(missing.score).toBe(10);
    expect(missing.items[9]).toMatchObject({ verdict: "unsure", answer: "" });
    expect(missing.items[9]?.guess).toBeUndefined();
  });

  it("marks a blank read with confidence wrong, leaves excluded items out and ignores items not in the key", () => {
    const key = keyOf(3, [{ exercise: "1", item: "4", answers: [], excluded: true }]);
    const r = scoreItems(key, [read(1, "word1"), read(2, "", 0.99), read(3, "word3"), read(4, "anything"), read(9, "extra")], strict);
    expect(r.items.map((i) => i.verdict)).toEqual(["right", "wrong", "right", "excluded"]);
    expect(r.items).toHaveLength(4);
    expect(r.score).toBe(6.7);
  });

  it("takes an open item's verdict from the judge when the answer is none of the samples, and leaves it unsure without one", () => {
    const key: { items: KeyItem[] } = { items: ["1", "2", "3", "4"].map((item) => ({ exercise: "5", item, answers: ["I like it."], open: true })) };
    const ans = (item: string, answer: string): ExtractedAnswer => ({ exercise: "5", item, answer, confidence: 0.95 });
    const r = scoreItems(key, [ans("1", "I like it"), ans("2", "I love this game."), ans("3", "I liking game"), ans("4", "Maybe so")], {
      ...strict,
      judge: (i) => (i.answer === "I love this game." ? "right" : i.answer === "I liking game" ? "wrong" : undefined),
    });
    expect(r.items.map((i) => i.verdict)).toEqual(["right", "right", "wrong", "unsure"]);
    // The number is counted here: 2 of 3.
    expect(r.score).toBe(6.7);
  });

  it("keeps the second reading of unclear writing, and asks the student only when one of the two is right", () => {
    const [ask, no] = scoreItems(keyOf(2), [{ ...read(1, "ward1", 0.5), other: "word1" }, { ...read(2, "nenxpaper", 0.5), other: "nenspaper" }], strict).items;
    expect(ask).toMatchObject({ verdict: "unsure", unclear: true, answer: "ward1", other: "word1" });
    expect(no).toMatchObject({ verdict: "unsure", answer: "nenxpaper", other: "nenspaper" });
    expect(no?.unclear).toBeUndefined();
  });

  it("matches labels written differently and keeps the box and the key's first answer", () => {
    const box = { x: 0.1, y: 0.2, w: 0.3, h: 0.05 };
    const r = scoreItems({ items: [{ exercise: "Bài 2", item: "Câu 3", answers: ["went", "had gone"] }] }, [{ exercise: "2", item: "3.", answer: "Had gone", confidence: 0.9, box }], strict);
    expect(r.items[0]).toEqual({ exercise: "Bài 2", item: "Câu 3", answer: "Had gone", verdict: "right", key: "went", box, confidence: 0.9 });
  });

  it("gives no score, never 0, when nothing is graded", () => {
    const items: Graded[] = [
      { exercise: "1", item: "1", answer: "", verdict: "unsure" },
      { exercise: "1", item: "2", answer: "", verdict: "excluded" },
    ];
    expect(scoreOf(items)).toEqual({ score: undefined, right: 0, graded: 0 });
    // A page the reader could not read at all.
    expect(scoreItems(keyOf(3), [], strict)).toMatchObject({ score: undefined, graded: 0 });
  });
});
