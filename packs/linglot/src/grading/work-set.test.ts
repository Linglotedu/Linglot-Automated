import { describe, expect, it } from "vitest";
import { namesWorkbook, workbookSetIn, workSetIn } from "./work-set.js";

const pages = (text: string): number[] => workSetIn(text).map((p) => p.page);

describe("what was set", () => {
  it("reads the book pages a line names", () => {
    expect(pages("Workbook trang 24-25")).toEqual([24, 25]);
    expect(pages("WB p. 24, 26")).toEqual([24, 26]);
    expect(pages("Workbook pages 30 and 31")).toEqual([30, 31]);
    expect(pages("Workbook tr.12 và 14")).toEqual([12, 14]);
    expect(pages("Workbook buổi 12 (21/12)")).toEqual([]);
    expect(pages(`trang 1${"-".repeat(5000)}`)).toEqual([1]);
  });

  it("reads the exercises set on them, each with the page named before it", () => {
    expect(workSetIn("Workbook trang 24 bài 1, 3")).toEqual([{ page: 24, exercises: ["1", "3"] }]);
    expect(workSetIn("trang 24 bài 1-3, trang 25 bài 2")).toEqual([{ page: 24, exercises: ["1", "2", "3"] }, { page: 25, exercises: ["2"] }]);
    expect(workSetIn("Làm bài 2 và 4 trang 30")).toEqual([{ page: 30, exercises: ["2", "4"] }]);
    expect(workSetIn("Làm bài tập trang 30")).toEqual([{ page: 30 }]);
  });

  it("takes only the Workbook's pages from a line that names other books", () => {
    expect(workbookSetIn("SGK trang 12 bài 1, Workbook trang 40 bài 2; shadowing trang 8")).toEqual([{ page: 40, exercises: ["2"] }]);
    expect(workbookSetIn("Trang 40 Workbook")).toEqual([{ page: 40 }]);
    expect(workbookSetIn("SGK trang 12 và Workbook")).toEqual([]);
    expect(namesWorkbook("Làm sách bài tập trang 3")).toBe(true);
    expect(namesWorkbook("SGK trang 12")).toBe(false);
  });
});
