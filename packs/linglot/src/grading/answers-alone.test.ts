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
const shown = (sheets: ExtractedAnswer[][]): unknown => shownOn(book, sheets);
const shownOn = (pages: typeof book, sheets: ExtractedAnswer[][], named: number[] = []): unknown =>
  placeAnswers(sheets, pages, named).map(({ placed, rest }) => [...placed.map((p) => `${p.key.page}: ${p.answers.map((a) => `${a.exercise}/${a.item}`).join(" ")}`), ...(rest.length > 0 ? [`? ${rest.map((a) => `${a.exercise}/${a.item}`).join(" ")}`] : [])]);

describe("placeAnswers", () => {
  it("puts answers without a page number to their pages: two pages on one sheet, an exercise that goes on on the next, one with nothing right by its heading", () => {
    const one = sheet("1/1=river", "1/2=window", "1/3=garden", "1/4=market", "2/1=a", "2/2=b", "2/3=c", "3/1=Who knew?", "3/2=", "Vocabulary 1/1=c", "Vocabulary 1/2=a");
    const two = sheet("1/3=b", "1/4=d", "2/1=pick up", "2/2=look after", "Listening/1=B", "Listening/2=C", "Listening/3=A", "Listening/4=B");
    expect(shown([one, two])).toEqual([
      ["10: 1/1 1/2 1/3 1/4 2/1 2/2 2/3 3/1 3/2", "11: vocabulary 1/1 vocabulary 1/2"],
      ["11: vocabulary 1/3 vocabulary 1/4 vocabulary 2/1 vocabulary 2/2 listening 1/1 listening 1/2 listening 1/3 listening 1/4"],
    ]);
  });

  it("takes a number the key has in parts for those parts", () => {
    const pages = [page(10, { "1": ["river", "window", "garden", "market"] }), page(40, { "1": ["has slept", "has eaten", "was seen", "were lost"] })];
    pages[1]!.items = pages[1]!.items.map((k, i) => ({ ...k, item: ["1", "2a", "2b", "3"][i] ?? "" }));
    expect(shownOn(pages, [sheet("1/1=has slept", "1/2=has eaten, was seen", "1/3=were lost")])).toEqual([["40: 1/1 1/2a 1/2b 1/3"]]);
  });

  it("takes a second exercise 1 on the sheet for the other page's, by the heading of what stands beside it", () => {
    const one = sheet("1/1=river", "1/2=window", "1/3=garden", "1/4=market", "1 phần 2/1=c", "1 phần 2/2=a", "2/1=pick up", "2/2=look after");
    expect(shown([one])).toEqual([["10: 1/1 1/2 1/3 1/4", "11: vocabulary 1/1 vocabulary 1/2 vocabulary 2/1 vocabulary 2/2"]]);
  });

  it("takes a sheet sent once more for the same work, and an exercise with little right by a heading in words, wherever it stands", () => {
    const one = sheet("1/1=river", "1/2=window", "1/3=garden", "1/4=market", "2/1=a", "2/2=b", "2/3=c");
    expect(shown([one, one])).toEqual([["10: 1/1 1/2 1/3 1/4 2/1 2/2 2/3"], ["10: 1/1 1/2 1/3 1/4 2/1 2/2 2/3"]]);
    const two = sheet("Vocabulary 2/1=pick up", "Vocabulary 2/2=look after");
    expect(shown([one, two, sheet("Listening/1=B", "Listening/2=A", "Listening/3=C", "Listening/4=C")])).toEqual([
      ["10: 1/1 1/2 1/3 1/4 2/1 2/2 2/3"], ["11: vocabulary 2/1 vocabulary 2/2"], ["11: listening 1/1 listening 1/2 listening 1/3 listening 1/4"],
    ]);
  });

  it("finds the page of who has nearly everything wrong by the telling words of the wrong answers, misspelt ones too, and each exercise by what stands beside it", () => {
    const own = page(40, {
      "grammar 1": ["A, C", "B", "A", "C"], "grammar 2": ["used to climb", "didn't use to borrow", "used to whistle", "never used to paint"],
      "vocabulary 1": ["of", "in", "at", "to"], "vocabulary 2": ["proud of", "interested in", "terrible at", "married to"],
    });
    const other = page(41, { "grammar 1": ["B", "C", "A", "A"], "grammar 2": ["with friends", "with friends", "with friends", "with friends"] });
    const [one, two] = [sheet("1/1=A", "1/2=C", "1/3=B", "1/4=B", "2/1=climbed", "2/2=not borrow", "2/3=", "2/4=was painting"), sheet("1/1=of", "1/2=at", "1/3=in", "1/4=to", "2/1=prowd of", "2/2=intrested", "2/3=teribble on", "2/4=")];
    expect(shownOn([...book, own, other], [one, two])).toEqual([
      ["40: grammar 1/1 grammar 1/2 grammar 1/3 grammar 1/4 grammar 2/1 grammar 2/2 grammar 2/3 grammar 2/4"],
      ["40: vocabulary 1/1 vocabulary 1/2 vocabulary 1/3 vocabulary 1/4 vocabulary 2/1 vocabulary 2/2 vocabulary 2/3 vocabulary 2/4"],
    ]);
    // Words that stand at that number in many exercises tell nothing.
    const many = [41, 42, 43].map((n) => page(n, { "1": ["with friends", "with friends", "with friends", "with friends"] }));
    expect(shownOn(many, [sheet("1/1=friend", "1/2=my friends", "1/3=for friends", "1/4=friendly")])).toEqual([["? 1/1 1/2 1/3 1/4"]]);
  });

  it("leaves what no page answers for certain: letters alone, too few words, two pages with the same answers, an exercise of another book", () => {
    expect(shown([sheet("1/1=c", "1/2=a", "1/3=b", "1/4=d")])).toEqual([["? 1/1 1/2 1/3 1/4"]]);
    expect(shown([sheet("1/1=river", "1/2=window", "1/3=desert", "1/4=forest")])).toEqual([["? 1/1 1/2 1/3 1/4"]]);
    expect(shown([sheet("1/1=purple", "1/2=seven", "1/3=castle", "1/4=")])).toEqual([["? 1/1 1/2 1/3 1/4"]]);
    // Unless somebody said the page. One named where hardly anything fits is not believed.
    expect(shownOn(book, [sheet("1/1=purple", "1/2=seven", "1/3=castle", "1/4=")], [31])).toEqual([["31: 1/1 1/2 1/3 1/4"]]);
    expect(shownOn(book, [sheet("1/1=purple", "1/2=seven", "1/3=castle", "1/4=")], [10])).toEqual([["? 1/1 1/2 1/3 1/4"]]);
    expect(shown([sheet("1/1=river", "1/2=window", "1/3=garden", "1/4=market", "7/1=spoon", "7/2=plate", "8/1=c", "8/2=c", "8/3=b")])).toEqual([["10: 1/1 1/2 1/3 1/4", "? 7/1 7/2 8/1 8/2 8/3"]]);
  });
});
