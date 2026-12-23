import { describe, expect, it } from "vitest";
import { numberPages, shownPages } from "./library.js";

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

describe("shownPages", () => {
  const page = (shows: number | null, own: number) => ({ shows, own, exercises: true });
  const notes = (own: number) => ({ shows: null, own, exercises: false });
  it("drops the book's own number, and gives the pages left between two sure ones in order", () => {
    expect(shownPages([page(16, 28), notes(29), page(31, 31), page(null, 32), notes(33), page(35, 35), page(20, 36)])).toEqual([16, null, 17, 18, null, 19, 20]);
  });
  it("leaves a gap open when the count does not fit, and shows nothing for a book that shows no pages", () => {
    expect(shownPages([page(16, 28), page(null, 29), page(20, 30)])).toEqual([16, null, 20]);
    expect(shownPages([page(null, 8), page(null, 9)])).toEqual([null, null]);
  });
});
