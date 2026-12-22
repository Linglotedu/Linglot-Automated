import { describe, expect, it } from "vitest";
import { numberPages } from "./library.js";

const pagesOf = (read: number[][]) => Object.fromEntries(numberPages(read));

describe("numberPages", () => {
  it("fills pictures without a number and drops a number its neighbours do not bear out", () => {
    expect(pagesOf([[], [], [4], [], [6], [71], [8]])).toEqual({ 2: 0, 3: 1, 4: 2, 5: 3, 6: 4, 7: 5, 8: 6 });
  });
  it("goes on after pages missing from the file, and leaves open what lies between", () => {
    expect(pagesOf([[1], [2], [3], [], [10], [11]])).toEqual({ 1: 0, 2: 1, 3: 2, 10: 4, 11: 5 });
  });
  it("reads an open book, two pages on a picture", () => {
    expect(pagesOf([[4, 5], [6, 7], []])).toEqual({ 4: 0, 5: 0, 6: 1, 7: 1, 8: 2, 9: 2 });
  });
  it("has nothing for a file without numbers", () => {
    expect(pagesOf([[], []])).toEqual({});
  });
});
