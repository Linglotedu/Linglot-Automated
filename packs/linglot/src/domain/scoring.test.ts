import { describe, expect, it } from "vitest";
import { byKeyNumbers, formatScore, matchesKey, needsJudge, normalizeAnswer, roundTenth, scoreItems, scoreOf, type ExtractedAnswer, type Graded, type KeyItem } from "./scoring.js";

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

  it("finds the answer behind the word that was given, as children write it in an exercise book", () => {
    const right = (answer: string, ...accepted: string[]): boolean => matchesKey(answer, accepted, { strictSpelling: true });
    for (const s of ["Write → Written", "write -> written", "write --> written.", "write => written", "write – written", "write- written", "write -written", "write = written", "write: written", "write - wrote - written"]) expect([s, right(s, "written")]).toEqual([s, true]);
    expect(right("3 - c", "c")).toBe(true);
    expect(right("told → asked", "asked")).toBe(true);
    // The word before the arrow is no answer, a wrong one after it stays wrong, and a hyphen inside a word is no dash.
    for (const [s, key] of [["written → write", "written"], ["write → writed", "written"], ["part-time", "time"], ["A - B", "B"], ["write →", "write"]] as const) expect([s, right(s, key)]).toEqual([s, false]);
    expect(right("what was the light → what the light was", "✓")).toBe(false);
  });

  it("takes more of the printed sentence than the gap, when the key has that sentence in full; never less, or another word in it", () => {
    const key = ["lent out", "Have you lent out that bike which was too small for you?"];
    const right = (answer: string): boolean => matchesKey(answer, key, { strictSpelling: true });
    for (const s of ["have you lent out", "Have you lent out that bike", "lent out that bike?"]) expect([s, right(s)]).toEqual([s, true]);
    for (const s of ["lent", "have you", "ever lent out", "you have lent out", "that bike"]) expect([s, right(s)]).toEqual([s, false]);
    expect(matchesKey("have you lent out", ["lent out"], { strictSpelling: true })).toBe(false);
    expect(matchesKey("haven't been", ["been", "Tom has been to Rome."], { strictSpelling: true })).toBe(false);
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

  it("asks a model about words that are not the key's, never about a blank, a mere mark or where the key is one", () => {
    const open = { open: true, answers: ["has charged", "He has charged me."] };
    expect(["has charged", "", "✗", "has"].map((x) => needsJudge(open, x))).toEqual([false, false, false, true]);
    expect(needsJudge({ answers: ["are bored with"] }, "bored with")).toBe(true);
    expect(needsJudge({ answers: ["✓", "empty"] }, "has gone")).toBe(false);
    expect(needsJudge({ answers: ["F", "False"] }, "T")).toBe(false);
  });

  it("several right choices count in any order and however they are written, an order only as it is; no model judges a letter", () => {
    const right = (key: string[], ...said: string[]): boolean[] => said.map((x) => matchesKey(x, key, { strictSpelling: true }));
    expect(right(["B, C", "B and C", "may, might"], "C, B", "BC", "b and c", "B/C", "b c", "might, may", "B", "A, C", "A, B, C")).toEqual([true, true, true, true, true, false, false, false, false]);
    expect(right(["d, a, c, b"], "d a c b", "DACB", "a, b, c, d")).toEqual([true, true, false]);
    const open: Pick<KeyItem, "open" | "answers"> = { open: true, answers: ["B, C", "may, might"] };
    expect(["A", "a, c", "AC", "can", "perhaps may"].map((x) => needsJudge(open, x))).toEqual([false, false, false, true, true]);
    // A letter where the key has none is an answer like any other.
    expect(needsJudge({ open: true, answers: ["an apple"] }, "a")).toBe(true);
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

  it("decides and counts what was read without certainty too, and says that it is in doubt", () => {
    const sure = Array.from({ length: 9 }, (_, i) => read(i + 1, `word${i + 1}`));
    const last = (o: ExtractedAnswer[]) => scoreItems(keyOf(10), [...sure, ...o], strict);
    expect(last([read(10, "w0rd10", 0.3)])).toMatchObject({ score: 9, graded: 10 });
    expect(last([read(10, "w0rd10", 0.3)]).items[9]).toMatchObject({ verdict: "wrong", answer: "w0rd10", doubt: true, unclear: true });
    expect(last([read(10, "word10", 0.3)]).items[9]).toMatchObject({ verdict: "right", doubt: true });
    // Not seen in an exercise that was begun: a gap.
    expect(last([])).toMatchObject({ score: 9, graded: 10 });
    expect(last([]).items[9]).toMatchObject({ verdict: "wrong", answer: "", doubt: true });
    expect(last([]).items.filter((i) => i.doubt === true)).toHaveLength(1);
  });

  it("leaves out only what there is nothing to decide by: an exercise nothing was seen of, and an answer he does not know himself", () => {
    const key = keyOf(1, [{ exercise: "2", item: "1", answers: ["x"] }, { exercise: "3", item: "1", answers: [], unsure: true }, { exercise: "3", item: "2", answers: [], unsure: true }]);
    const seen = [read(1, "word1"), { exercise: "3", item: "1", answer: "game", confidence: 0.95 }, { exercise: "3", item: "2", answer: "", confidence: 0.95 }];
    const r = scoreItems(key, seen, strict);
    expect(r.items.map((i) => i.verdict)).toEqual(["right", "unsure", "unsure", "wrong"]);
    expect(r.items.some((i) => i.doubt === true)).toBe(false);
    // Another photo of the page shows that exercise 2 was begun.
    expect(scoreItems(key, seen, { ...strict, begun: new Set(["2"]) }).items[1]).toMatchObject({ verdict: "wrong", doubt: true });
    // Unless a photo of the work could not be read: it may stand there.
    expect(scoreItems(key, seen, { ...strict, begun: new Set(["2"]), lost: true }).items[1]).not.toHaveProperty("doubt");
    expect(scoreItems(key, seen, { ...strict, begun: new Set(["2"]), lost: true }).items[1]?.verdict).toBe("unsure");
  });

  it("marks by an answer of his own he is not sure of, in doubt either way; a gap is a gap", () => {
    const key = { items: ["1", "2", "3"].map((item): KeyItem => ({ exercise: "1", item, answers: ["went"], unsure: true })) };
    const r = scoreItems(key, [read(1, "went"), read(2, "goed"), read(3, "")], strict);
    expect(r.items.map((i) => [i.verdict, i.doubt])).toEqual([["right", true], ["wrong", true], ["wrong", undefined]]);
  });

  it("marks a blank read with confidence wrong, leaves excluded items out and ignores items not in the key", () => {
    const key = keyOf(3, [{ exercise: "1", item: "4", answers: [], excluded: true }]);
    const r = scoreItems(key, [read(1, "word1"), read(2, "", 0.99), read(3, "word3"), read(4, "anything"), read(9, "extra")], strict);
    expect(r.items.map((i) => i.verdict)).toEqual(["right", "wrong", "right", "excluded"]);
    expect(r.items).toHaveLength(4);
    expect(r.score).toBe(6.7);
  });

  it("takes an open item's verdict from the judge when the answer is none of the samples; one with no clear mistake is right, in doubt", () => {
    const key: { items: KeyItem[] } = { items: ["1", "2", "3", "4"].map((item) => ({ exercise: "5", item, answers: ["I like it."], open: true })) };
    const ans = (item: string, answer: string): ExtractedAnswer => ({ exercise: "5", item, answer, confidence: 0.95 });
    const r = scoreItems(key, [ans("1", "I like it"), ans("2", "I love this game."), ans("3", "I liking game"), ans("4", "Maybe so")], {
      ...strict,
      judge: (i) => (i.answer === "I love this game." ? { verdict: "right" } : i.answer === "I liking game" ? { verdict: "wrong" } : undefined),
    });
    expect(r.items.map((i) => i.verdict)).toEqual(["right", "right", "wrong", "right"]);
    expect(r.items.map((i) => i.doubt)).toEqual([undefined, undefined, undefined, true]);
    // The number is counted here: 3 of 4.
    expect(r.score).toBe(7.5);
  });

  it("asks the judge about one right answer too: written otherwise it is right, with a word put right where it says so, and without a word from it wrong", () => {
    const key: { items: KeyItem[] } = { items: ["1", "2", "3"].map((item) => ({ exercise: "3", item, answers: ["are bored with"] })) };
    const ans = (item: string, answer: string): ExtractedAnswer => ({ exercise: "3", item, answer, confidence: 0.95 });
    const r = scoreItems(key, [ans("1", "bored with"), ans("2", "are bord with"), ans("3", "look for")], {
      ...strict,
      judge: (i) => (i.item === "1" ? { verdict: "right" } : i.item === "2" ? { verdict: "right", fix: "bored" } : undefined),
    });
    expect(r.items.map((i) => [i.verdict, i.fix, i.doubt])).toEqual([["right", undefined, undefined], ["right", "bored", undefined], ["wrong", undefined, undefined]]);
  });

  it("of two readings of unclear writing takes the one that is right, in doubt; of two mistakes it does not matter which", () => {
    const [ask, no] = scoreItems(keyOf(2), [{ ...read(1, "ward1", 0.5), other: "word1" }, { ...read(2, "nenxpaper", 0.5), other: "nenspaper" }], strict).items;
    expect(ask).toMatchObject({ verdict: "right", doubt: true, unclear: true, answer: "word1", other: "ward1" });
    expect(no).toMatchObject({ verdict: "wrong", answer: "nenxpaper", other: "nenspaper" });
    expect([no?.unclear, no?.doubt]).toEqual([undefined, undefined]);
  });

  it("puts an answer under the parts the key splits its number into: cut by a sign or its words, else the part it fits, or the first", () => {
    const parts = (...answers: string[]): KeyItem[] => answers.map((x, i) => ({ exercise: "3", item: `5${"abc"[i] ?? ""}`, answers: [x] }));
    const under = (key: KeyItem[], answer: string): string[] => byKeyNumbers(key, [{ exercise: "Bài 3", item: "5.", answer, confidence: 1, box: { x: 0.2, y: 0.5, w: 0.4, h: 0.02 } }]).map((a) => `${a.item}=${a.answer}@${a.box?.x.toFixed(2) ?? ""}`);
    const two = parts("has never sung", "has danced");
    expect(under(two, "has never sung")).toEqual(["5a=has never sung@0.20"]);
    expect(under(two, "has danced")).toEqual(["5b=has danced@0.20"]);
    expect(under(two, "has never sung / danced")).toEqual(["5a=has never sung@0.20", "5b=danced@0.48"]);
    expect(under(two, "has never sung has dance")).toEqual(["5a=has never sung@0.20", "5b=has dance@0.44"]);
    expect(under(two, "never sing")).toEqual(["5a=never sing@0.20"]);
    expect(under(parts("Are", "going"), "is going")).toEqual(["5a=is@0.20", "5b=going@0.31"]);
    expect(under(parts("red", "green", "blue"), "red, green, black")).toEqual(["5a=red@0.20", "5b=green@0.29", "5c=black@0.45"]);
    // A number the key has as it is, and one of which a part was read, stay as they are.
    expect(under([{ exercise: "3", item: "5", answers: ["x"] }], "y")).toEqual(["5.=y@0.20"]);
    expect(byKeyNumbers(two, [{ exercise: "3", item: "5", answer: "y", confidence: 1 }, { exercise: "3", item: "5b", answer: "has danced", confidence: 1 }]).map((a) => a.item)).toEqual(["5", "5b"]);
  });

  it("takes an exercise that was read by its number alone for the key's with that number, and lets the name stay where two could be meant", () => {
    const key = (exercise: string, ...answers: string[]): KeyItem[] => answers.map((x, i) => ({ exercise, item: String(i + 1), answers: [x] }));
    const wrote = (exercise: string, ...answers: string[]): ExtractedAnswer[] => answers.map((answer, i) => ({ exercise, item: String(i + 1), answer, confidence: 1 }));
    const names = (k: KeyItem[], ...a: ExtractedAnswer[][]): string[] => [...new Set(byKeyNumbers(k, a.flat()).map((x) => x.exercise))];
    const page = [...key("vocabulary 1", "river", "window", "garden"), ...key("vocabulary 2", "picks", "looks"), ...key("writing 4", "ran", "saw")];
    expect(names(page, wrote("1", "river", "window", "market"), wrote("2", "pick", "look"))).toEqual(["vocabulary 1", "vocabulary 2"]);
    // The key may be the one with the bare number.
    expect(names(key("1", "river", "window"), wrote("Grammar 1", "river", "lake"))).toEqual(["1"]);
    // Two headings that count from 1: both were read, in their order; or one, told by its answers; or one that nothing tells.
    const two = [...key("grammar 1", "been", "gone", "seen"), ...key("listening 1", "A", "B", "C")];
    expect(names(two, wrote("1", "went", "go", "saw"), wrote("1 phần 2", "C", "C", "C"))).toEqual(["grammar 1", "listening 1"]);
    expect(names(two, wrote("1", "A", "B", "C"))).toEqual(["listening 1"]);
    expect(names(two, wrote("1", "A", "B", "A"))).toEqual(["1"]);
    // An exercise 1 without a key above it: the answers say which is the key's; when they do not, neither is marked.
    const one = key("grammar 1", "been", "gone", "seen");
    expect(names(one, wrote("1", "yes", "no", "no"), wrote("1 phần 2", "been", "gone", "seen"))).toEqual(["1", "grammar 1"]);
    expect(names(one, wrote("1", "yes", "no", "no"), wrote("1 phần 2", "been", "gone", "saw"))).toEqual(["1", "1 phần 2"]);
    expect(names(one, wrote("1", "a story"))).toEqual(["1"]);
    // One question left out and the rest wrong: the other exercise only has as many questions as were answered, which says nothing.
    const five = [...key("grammar 1", "been", "gone", "seen", "sung", "made"), ...key("vocabulary 1", "river", "window", "garden", "market")];
    expect(names(five, wrote("1", "be", "go", "see", "sing"))).toEqual(["1"]);
    expect(names(five, wrote("1", "been", "gone", "seen", "sing"))).toEqual(["grammar 1"]);
    expect(names(one, wrote("1", "yes", "no", "no"), wrote("1 phần 2", "being", "going"))).toEqual(["1", "1 phần 2"]);
    // Another heading, or a number the page does not have, is another exercise.
    expect(names(page, wrote("Vocabulary 1", "river"), wrote("1 phần 2", "a story"), wrote("Reading 2", "picks", "looks"), wrote("7", "ran"))).toEqual(["Vocabulary 1", "1 phần 2", "Reading 2", "7"]);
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
