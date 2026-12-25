import { describe, expect, it } from "vitest";
import type { ExtractedAnswer } from "../domain/scoring.js";
import { joinReadings } from "./one-page.js";

/** "1/2=went" is the answer to question 2 of exercise 1. */
const said = (...answers: string[]): ExtractedAnswer[] =>
  answers.map((s) => {
    const [, exercise = "", item = "", answer = ""] = /^(.+)\/(.+?)=(.*)$/u.exec(s) ?? [];
    return { exercise, item, answer, confidence: 0.95 };
  });
const shown = (all: ExtractedAnswer[][]): string[][] => all.map((p) => p.map((a) => `${a.exercise}/${a.item}=${a.confidence === 0 ? "?" : a.answer}`));

describe("joinReadings", () => {
  const key = ["1/1", "1/2", "3/1", "3/2", "3/5a", "3/5b"].map((q) => ({ exercise: q.split("/")[0] ?? "", item: q.split("/")[1] ?? "", answers: ["x"] }));

  it("shares the questions of a page between its halves: none twice, none missed because the other half has it", () => {
    const top = said("1/1=a", "1/2=b", "3/1=c", "3/2=");
    const bottom = said("3/2=d", "3/5a=e", "3/5b=f");
    expect(shown(joinReadings(key, [{ first: top, again: top }, { first: said("3/2=d", "3/5=e, f"), again: bottom }]))).toEqual([["1/1=a", "1/2=b", "3/1=c"], ["3/2=d", "3/5a=e", "3/5b=f"]]);
    // Read on neither: told once.
    expect(shown(joinReadings(key, [{ first: top, again: top }, { first: bottom, again: said("3/2=d", "3/5b=f") }]))).toEqual([["1/1=a", "1/2=b", "3/1=c"], ["3/2=d", "3/5b=f", "3/5a=?"]]);
  });

  it("takes the later of two photos of the whole page, and from the earlier one only what the later does not show", () => {
    const whole = said("1/1=a", "1/2=b", "3/1=c", "3/2=d", "3/5a=e", "3/5b=f");
    const later = said("1/1=a", "1/2=", "3/1=c", "3/2=d", "3/5a=e", "3/5b=f");
    expect(shown(joinReadings(key, [{ first: whole, again: whole }, { first: later, again: later }]))).toEqual([["1/2=b"], ["1/1=a", "3/1=c", "3/2=d", "3/5a=e", "3/5b=f"]]);
  });

  it("counts what is on a sheet of its own there, not as left blank on the page", () => {
    const page = said("1/1=a", "1/2=b", "3/1=", "3/2=", "3/5a=", "3/5b=");
    const sheet = said("Ex 3/1=c", "Ex 3/2=d", "Ex 3/5a=e", "Ex 3/5b=f");
    expect(shown(joinReadings(key, [{ first: page, again: page }, { first: sheet }]))).toEqual([["1/1=a", "1/2=b"], ["3/1=c", "3/2=d", "3/5a=e", "3/5b=f"]]);
  });

  it("keeps the questions the key has no answer for, and exercises that only share a number", () => {
    const first = said("1/1=a", "1/2=b", "1/3=own words", "7/1=z");
    expect(shown(joinReadings(key, [{ first, again: said("1/1=a", "1/2=b") }]))).toEqual([["1/1=a", "1/2=b", "1/3=own words", "7/1=z"]]);
    const two = ["grammar 1", "vocabulary 1"].map((exercise) => ({ exercise, item: "1", answers: ["x"] }));
    expect(shown(joinReadings(two, [{ first: said("1/1=a") }, { first: said("1/1=b") }]))).toEqual([["1/1=a"], ["1/1=b"]]);
  });

  it("leaves a photo that was not read again as it was", () => {
    expect(shown(joinReadings(key, [{ first: said("Exercise 1/1=a", "9/1=b") }]))).toEqual([["Exercise 1/1=a", "9/1=b"]]);
  });
});
