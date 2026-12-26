import { describe, expect, it } from "vitest";
import type { ExtractedAnswer, KeyItem } from "../domain/scoring.js";
import { placeAnswers } from "./answers-alone.js";

const page = (n: number, exercises: Record<string, string[]>): { page: number; items: KeyItem[] } => ({
  page: n,
  items: Object.entries(exercises).flatMap(([exercise, answers]) => answers.map((a, i) => ({ exercise, item: String(i + 1), answers: [a] }))),
});
const book = [
  page(10, { "1": ["river", "window", "garden", "market"], "2": ["a", "b", "c"], "3": ["Nobody knew.", "It rained."] }),
  page(11, { "vocabulary 1": ["c", "a", "b", "d"], "vocabulary 2": ["pick up", "look after"], "listening 1": ["B", "C", "A", "A"] }),
  page(30, { "1": ["purple", "seven", "castle", "winter"], "2": ["a", "b", "c"] }),
  page(31, { "1": ["purple", "seven", "castle", "summer"] }),
];
/** "1/2=went" is the answer to question 2 of the exercise headed "1". */
const sheet = (...answers: string[]): ExtractedAnswer[] =>
  answers.map((s) => {
    const [, exercise = "", item = "", answer = ""] = /^(.+)\/(.+?)=(.*)$/u.exec(s) ?? [];
    return { exercise, item, answer, confidence: 0.95 };
  });
const shown = (sheets: ExtractedAnswer[][]): unknown =>
  placeAnswers(sheets, book).map(({ placed, rest }) => [...placed.map((p) => `${p.key.page}: ${p.answers.map((a) => `${a.exercise}/${a.item}`).join(" ")}`), ...(rest.length > 0 ? [`? ${rest.map((a) => `${a.exercise}/${a.item}`).join(" ")}`] : [])]);

describe("placeAnswers", () => {
  it("puts answers without a page number to their pages: two pages on one sheet, an exercise that goes on on the next, one with nothing right by its heading", () => {
    const one = sheet("1/1=river", "1/2=window", "1/3=garden", "1/4=market", "2/1=a", "2/2=b", "2/3=c", "3/1=Who knew?", "3/2=", "Vocabulary 1/1=c", "Vocabulary 1/2=a");
    const two = sheet("1/3=b", "1/4=d", "2/1=pick up", "2/2=look after", "Listening/1=B", "Listening/2=C", "Listening/3=A", "Listening/4=B");
    expect(shown([one, two])).toEqual([
      ["10: 1/1 1/2 1/3 1/4 2/1 2/2 2/3 3/1 3/2", "11: vocabulary 1/1 vocabulary 1/2"],
      ["11: vocabulary 1/3 vocabulary 1/4 vocabulary 2/1 vocabulary 2/2 listening 1/1 listening 1/2 listening 1/3 listening 1/4"],
    ]);
  });

  it("takes a sheet sent once more for the same work, and an exercise with little right by a heading in words, wherever it stands", () => {
    const one = sheet("1/1=river", "1/2=window", "1/3=garden", "1/4=market", "2/1=a", "2/2=b", "2/3=c");
    expect(shown([one, one])).toEqual([["10: 1/1 1/2 1/3 1/4 2/1 2/2 2/3"], ["10: 1/1 1/2 1/3 1/4 2/1 2/2 2/3"]]);
    const two = sheet("Vocabulary 2/1=pick up", "Vocabulary 2/2=look after");
    expect(shown([one, two, sheet("Listening/1=B", "Listening/2=A", "Listening/3=C", "Listening/4=C")])).toEqual([
      ["10: 1/1 1/2 1/3 1/4 2/1 2/2 2/3"], ["11: vocabulary 2/1 vocabulary 2/2"], ["11: listening 1/1 listening 1/2 listening 1/3 listening 1/4"],
    ]);
  });

  it("leaves what no page answers for certain: letters alone, too few words, two pages with the same answers, an exercise of another book", () => {
    expect(shown([sheet("1/1=c", "1/2=a", "1/3=b", "1/4=d")])).toEqual([["? 1/1 1/2 1/3 1/4"]]);
    expect(shown([sheet("1/1=river", "1/2=window", "1/3=desert", "1/4=forest")])).toEqual([["? 1/1 1/2 1/3 1/4"]]);
    expect(shown([sheet("1/1=purple", "1/2=seven", "1/3=castle", "1/4=")])).toEqual([["? 1/1 1/2 1/3 1/4"]]);
    expect(shown([sheet("1/1=river", "1/2=window", "1/3=garden", "1/4=market", "7/1=spoon", "7/2=plate", "8/1=c", "8/2=c", "8/3=b")])).toEqual([["10: 1/1 1/2 1/3 1/4", "? 7/1 7/2 8/1 8/2 8/3"]]);
  });
});
