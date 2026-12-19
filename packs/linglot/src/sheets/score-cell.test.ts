import { describe, expect, it } from "vitest";
import { scoreFromSheetCell } from "./score-cell.js";

/** The serial number Sheets stores for a calendar date (days since 1899-12-30). */
const serial = (iso: string): number => (Date.parse(`${iso}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000;

describe("scoreFromSheetCell", () => {
  it("turns a score Sheets read as a day.month date back into the score", () => {
    expect(scoreFromSheetCell("2026-05-09")).toBe(9.5);
    expect(scoreFromSheetCell("2026-08-07")).toBe(7.8);
    expect(scoreFromSheetCell(serial("2026-05-09"))).toBe(9.5);
    expect(scoreFromSheetCell(serial("2026-08-07"))).toBe(7.8);
  });

  it("reads a decimal comma, a decimal point and plain numbers", () => {
    expect(scoreFromSheetCell("9,5")).toBe(9.5);
    expect(scoreFromSheetCell(" 8.25 ")).toBe(8.25);
    expect(scoreFromSheetCell("10")).toBe(10);
    expect(scoreFromSheetCell(9.5)).toBe(9.5);
    expect(scoreFromSheetCell(0)).toBe(0);
  });

  it("gives undefined for anything that is not a score", () => {
    for (const v of ["", "  ", "Đầy đủ", "9.5 điểm", "11", "-1", "2026-13-40", "2026-05-11"]) expect(scoreFromSheetCell(v), v).toBeUndefined();
    expect(scoreFromSheetCell(serial("2026-05-11"))).toBeUndefined();
    expect(scoreFromSheetCell(Number.NaN)).toBeUndefined();
    expect(scoreFromSheetCell(-2)).toBeUndefined();
  });
});
