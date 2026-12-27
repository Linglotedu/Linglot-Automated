import { describe, expect, it } from "vitest";
import { vnDate } from "@linglot/core";
import { parseHandIn, readK12Cell, readTable, readWebCell, splitTable, timeVerdict, weekCutoff, weekPrinted } from "./imports.js";

const WEEK = "2026-W52";

describe("imports: hand-in times", () => {
  it("reads the usual ways a site writes a time", () => {
    expect(parseHandIn("25/12/2026 19:42", WEEK)?.at).toEqual(vnDate(2026, 12, 25, 19, 42));
    expect(parseHandIn("25/12 19:42", WEEK)?.at).toEqual(vnDate(2026, 12, 25, 19, 42));
    expect(parseHandIn("19:42 25-12-2026", WEEK)?.at).toEqual(vnDate(2026, 12, 25, 19, 42));
    expect(parseHandIn("2026-12-25 19:42:10", WEEK)?.at).toEqual(vnDate(2026, 12, 25, 19, 42));
    expect(parseHandIn("27/12/26", WEEK)).toMatchObject({ dateOnly: true });
  });

  it("takes the year from the week asked for, also across New Year", () => {
    expect(parseHandIn("2/1 08:00", "2026-W53")?.at).toEqual(vnDate(2027, 1, 2, 8, 0));
    expect(parseHandIn("31/12 08:00", "2026-W53")?.at).toEqual(vnDate(2026, 12, 31, 8, 0));
  });

  it("refuses what is not a time or a day that does not exist", () => {
    expect(parseHandIn("hôm qua", WEEK)).toBeUndefined();
    expect(parseHandIn("31/2/2026 10:00", WEEK)).toBeUndefined();
    expect(parseHandIn("", WEEK)).toBeUndefined();
  });

  it("counts a hand-in up to Sunday 20:00 and not after", () => {
    expect(weekCutoff(WEEK, "20:00")).toEqual(vnDate(2026, 12, 27, 20, 0));
    expect(timeVerdict({ at: vnDate(2026, 12, 27, 20, 0), dateOnly: false }, WEEK, "20:00")).toBe("ok");
    expect(timeVerdict({ at: vnDate(2026, 12, 27, 20, 1), dateOnly: false }, WEEK, "20:00")).toBe("late");
    expect(timeVerdict({ at: vnDate(2026, 12, 26, 12, 0), dateOnly: true }, WEEK, "20:00")).toBe("ok");
    expect(timeVerdict({ at: vnDate(2026, 12, 27, 12, 0), dateOnly: true }, WEEK, "20:00")).toBe("vague");
    expect(timeVerdict({ at: vnDate(2026, 12, 28, 12, 0), dateOnly: true }, WEEK, "20:00")).toBe("late");
  });
});

describe("imports: the week a page is about", () => {
  it("reads it from the title or from the days chosen on the site, which run from Sunday to Sunday", () => {
    for (const [text, week] of [
      ["Tuần 15 (14/12-20/12)", "2026-W51"], ["Tuần 21/12 – 27/12/2026", WEEK], ["21/12–25/12", WEEK], ["Kết quả B1.9 tuần 21.12-27.12", WEEK], ["21-27/12", WEEK], ["từ 21 đến 27/12", WEEK],
      ["Ngày giao bài: 20 thg 12 - 27 thg 12", WEEK], ["20 thg 12, 2026 – 27 thg 12, 2026", WEEK], ["20 tháng 12 năm 2026 - 27 tháng 12 năm 2026", WEEK], ["Tuần 2 (28/12- 3/1)", "2026-W53"], ["28-12-2026 - 03-01-2027", "2026-W53"],
    ] as const) expect(weekPrinted(text, WEEK), text).toBe(week);
  });

  it("says nothing where no two days about a week apart stand", () => {
    for (const text of ["", "B1.9 - TAK12", "25/12/2026 19:42", "Hạn 27/12", "1/12 - 31/12", "26/12 - 27/12", "18/20", "Buổi 12, 13", "25/12 19:42 26/12 20:10 27/12 09:00"]) expect(weekPrinted(text, WEEK), text).toBeUndefined();
  });
});

describe("imports: cells", () => {
  it("reads K12 results and nothing else as a result", () => {
    expect(readK12Cell("18/20")).toEqual({ k12: { correct: 18, assigned: 20 } });
    expect(readK12Cell(" 22 / 20 câu")).toEqual({ k12: { correct: 22, assigned: 20 } });
    expect(readK12Cell("")).toEqual({ noResult: true });
    expect(readK12Cell("Chưa làm")).toEqual({ noResult: true });
    expect(readK12Cell("90%")).toHaveProperty("unsure");
    expect(readK12Cell("18")).toHaveProperty("unsure");
    expect(readK12Cell("70/20")).toHaveProperty("unsure");
    expect(readK12Cell("5/0")).toHaveProperty("unsure");
  });

  it("takes a handful for exercises done, not for right answers: a TAK12 paper has 20 questions", () => {
    expect(readK12Cell("2/3")).toEqual({ tasks: { done: 2, given: 3 } });
    expect(readK12Cell("0/3")).toEqual({ noResult: true });
    expect(readK12Cell("7/10")).toEqual({ k12: { correct: 7, assigned: 10 } });
  });

  it("reads web marks up to 100", () => {
    expect(readWebCell("9,5")).toEqual({ value: 9.5 });
    expect(readWebCell("85")).toEqual({ value: 85 });
    expect(readWebCell("120")).toHaveProperty("unsure");
    expect(readWebCell("tốt")).toHaveProperty("unsure");
    expect(readWebCell("")).toEqual({ noResult: true });
  });
});

describe("imports: tables", () => {
  it("splits tab, semicolon, comma, bar and a result at the end of a line", () => {
    expect(splitTable("a\tb\nc\td")).toEqual([["a", "b"], ["c", "d"]]);
    expect(splitTable("a;b\nc;d")).toEqual([["a", "b"], ["c", "d"]]);
    expect(splitTable('"Lê, An",5\nBình,6')).toEqual([["Lê, An", "5"], ["Bình", "6"]]);
    expect(splitTable("| Tên | Điểm |\n| An | 5/10 |")).toEqual([["Tên", "Điểm"], ["An", "5/10"]]);
    expect(splitTable("Nguyễn An 18/20\nTrần Bình 9/20")).toEqual([["Nguyễn An", "18/20"], ["Trần Bình", "9/20"]]);
  });

  it("finds the columns by their headings and keeps the lines it is not sure of apart", () => {
    const t = readTable(splitTable("STT;Họ và tên;Kết quả;Thời gian nộp\n1;Nguyễn An;18/20;26/12/2026 10:00\n2;Trần Bình;gần đủ;26/12/2026 10:00\n3;Lê Chi;;\nTổng;;;"), WEEK);
    expect(t.source).toBe("k12");
    expect(t.hasTimes).toBe(true);
    expect(t.rows.map((r) => [r.name, r.k12?.correct, r.unsure !== undefined, r.noResult === true])).toEqual([
      ["Nguyễn An", 18, false, false],
      ["Trần Bình", undefined, true, false],
      ["Lê Chi", undefined, false, true],
    ]);
  });

  it("reads the list K12 exports of a class: exercises given and done, no marks and no times", () => {
    const t = readTable(splitTable("Tên học sinh;Tên lớp;Số b/tập được giao;Đã hoàn thành;Tỉ lệ hoàn thành;Đang làm;Chưa làm;Quá hạn\nNguyễn An;B1.9;3;3;100%;0;0;0\nTrần Bình;B1.9;3;1;33%;1;1;0\nLê Chi;B1.9;3;0;0%;3;0;0\nVũ Dung;B1.9;;;;;;"), WEEK);
    expect([t.source, t.hasTimes]).toEqual(["k12", false]);
    expect(t.rows).toEqual([
      { name: "Nguyễn An", tasks: { done: 3, given: 3 } },
      { name: "Trần Bình", tasks: { done: 1, given: 3 } },
      { name: "Lê Chi", noResult: true },
      { name: "Vũ Dung", unsure: "không rõ số bài" },
    ]);
  });

  it("knows a web table by its Shadowing and summary columns", () => {
    const t = readTable(splitTable("Họ tên,Shadowing,Tóm tắt\nNguyễn An,85,7\nTrần Bình,,9"), WEEK);
    expect(t.source).toBe("web");
    expect(t.hasTimes).toBe(false);
    expect(t.rows[0]?.web).toEqual({ shadowing: 85, summary: 7 });
    expect(t.rows[1]?.web).toEqual({ summary: 9 });
  });

  it("does not guess which kind a bare mark is", () => {
    const t = readTable(splitTable("Họ tên;Điểm\nNguyễn An;85\nTrần Bình;70"), WEEK, "web");
    expect(t.rows.every((r) => r.unsure !== undefined)).toBe(true);
  });
});
