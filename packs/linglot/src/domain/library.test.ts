import { describe, expect, it } from "vitest";
import { shownPages } from "./library.js";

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
