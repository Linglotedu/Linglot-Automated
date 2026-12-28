import { describe, expect, it } from "vitest";
import { datedRows, dueWork, freeDays, nextWeekOf, parsePlanTab, readCell, statsHeaderProblems, type NextWeekOptions } from "./plan-tab.js";

const TODAY = "2026-12-21";
const kinds = (text: string): string[] => readCell(text).work.map((w) => `${w.kind}:${w.title}${w.weak ? " (weak)" : ""}`);

/** An invented week: lesson on Tuesday, written like a class file (column B and C). */
const week = (header: string, lesson: string, o: { intro?: string[]; thu?: string } = {}): string[][] => [
  ["", header],
  ...(o.intro ?? ["Ngày"]).map((l, i) => ["", l, i === 0 ? "Nhiệm vụ HS" : ""]),
  ["", "Thứ 2", "Nộp Shadowing"],
  ["", "Thứ 3", lesson],
  ["", "Thứ 4", ""],
  ["", "Thứ 5", o.thu ?? "Nạp BT wb"],
  ["", "Thứ 6", "Nộp TAK12"],
  ["", "Thứ 7", "Làm nốt bài còn thiếu"],
  ["", "CN", ""],
  [],
];
const read = (...blocks: string[][][]) => parsePlanTab(blocks.flat(), TODAY);
const texts = (p: { text: { vi: string } }[]): string[] => p.map((x) => x.text.vi);

describe("readCell", () => {
  it("reads the lesson, its number and its hour inside a sentence", () => {
    expect(readCell("HỌC BUỔI 8 lúc 20h nhé.").lessons).toEqual([{ n: 8, start: "20:00" }]);
    expect(readCell("Các em học buổi 7 lúc 20h30 nhé").lessons).toEqual([]);
    expect(readCell("Học buổi 7 lúc 20h30, nhận BT Workbook 7 + Nộp vở ghi")).toMatchObject({ lessons: [{ n: 7, start: "20:30" }], work: [{ kind: "notebook", title: "Vở ghi" }] });
    expect(readCell("HỌC BUỔI 9 lúc 19h30-21h15\nGV trả bài + thống kê + giao bài mới")).toEqual({ lessons: [{ n: 9, start: "19:30" }], work: [], off: false, unread: [] });
    expect(readCell("Học 8h tối").lessons).toEqual([{ start: "20:00" }]);
    expect(readCell("HỌC BUỔI 9\nlúc 20h").lessons).toEqual([{ n: 9, start: "20:00" }]);
    expect(readCell("HỌC BUỔI 1 - ĐỢT 2 lúc 20h").lessons).toEqual([{ n: 1, start: "20:00" }]);
    expect(readCell("Buổi 5: 19h30").lessons).toEqual([{ n: 5, start: "19:30" }]);
    expect(readCell("HỌC ONLINE BUỔI 9_19H30 (ôn tập)").lessons).toEqual([{ n: 9, start: "19:30" }]);
    expect(readCell("Buổi 6 Grammar - Vocabulary: 19h - An").lessons).toEqual([{ n: 6, start: "19:00" }]);
    expect(readCell("Học buổi 5, hạn cuối: 22h").lessons).toEqual([{ n: 5 }]);
    expect(readCell("8h: Học buổi 5: Grammar - thầy An\n19h30: Học buổi 2: Speaking - cô Lan").lessons).toEqual([{ n: 5, start: "08:00" }, { n: 2, start: "19:30" }]);
  });

  it("knows an exam from work around an exam", () => {
    expect(readCell("HỌC BUỔI 15 lúc 19h (kiểm tra giữa khóa), nhận Workbook mới\nNộp TAK12, vở ghi")).toEqual({
      lessons: [{ n: 15, start: "19:00" }], exam: "midterm", off: false, unread: [], work: [{ kind: "k12", title: "TAK12" }, { kind: "notebook", title: "Vở ghi" }], workbookSet: "Workbook",
    });
    expect(readCell("HỌC BUỔI 13 lúc 20h\nMidterm test").exam).toBe("midterm");
    expect(readCell("Thi cuối kỳ")).toMatchObject({ exam: "final", lessons: [{}] });
    for (const t of ["Ôn thi giữa kỳ", "Chữa bài thi cuối khóa", "Nộp bài kiểm tra giữa khóa", "Xem lại và nộp hết bài còn thiếu"]) expect(readCell(t).exam, t).toBeUndefined();
  });

  it("takes what is handed in, not what is received or done by the teacher", () => {
    expect(kinds("Nạp bài tiếng Anh K12")).toEqual(["k12:TAK12"]);
    expect(kinds("Nộp vở chữa bài viết hôm trước\nNạp bài viết")).toEqual(["writing_fix:Vở chữa bài viết", "summary:Bài viết"]);
    expect(kinds("Nộp vở chữa workbook và Workbook 12")).toEqual(["workbook_fix:Vở chữa Workbook", "workbook:Workbook 12"]);
    expect(kinds("Nhận BT Workbook 12")).toEqual([]);
    expect(kinds("Nhận bài bổ trợ tuần mới")).toEqual([]);
    expect(kinds("Nạp bài shadowing\nGV thống kê bài của lớp")).toEqual(["shadowing:Shadowing"]);
    expect(kinds("Nộp essay/TAK12")).toEqual(["summary:Essay", "k12:TAK12"]);
    expect(kinds("Shadowing")).toEqual(["shadowing:Shadowing"]);
    expect(kinds("Chép lại bài tóm tắt đã sửa")).toEqual(["writing_fix:Vở chữa bài viết (weak)"]);
    expect(kinds("Nộp vở chép chữa viết của tuần trước")).toEqual(["writing_fix:Vở chữa bài viết"]);
    expect(kinds("Nộp vở chép bài viết")).toEqual(["writing_fix:Vở chữa bài viết"]);
    // By itself it is what was copied down in the lesson, whatever else is handed in that day.
    for (const said of ["Nộp vở chép  của tuần trước", "Nộp vở chép buổi học hôm trước"]) expect(kinds(said), said).toEqual(["notebook:Vở chép"]);
    expect(kinds("Nộp vở chép và Workbook 12")).toEqual(["notebook:Vở chép", "workbook:Workbook 12"]);
    expect(kinds("Nộp vở chép chữa Workbook")).toEqual(["workbook_fix:Vở chữa Workbook"]);
    expect(kinds("Xem lại và nộp hết bài còn thiếu")).toEqual([]);
    expect(readCell("Nộp phiếu từ vựng Unit 3").unread).toEqual(["nop phieu tu vung unit 3"]);
  });

  it("reads a day off", () => {
    expect(readCell("Nghỉ học (trường tổ chức dã ngoại 5-9)")).toEqual({ lessons: [], work: [], off: true, unread: [] });
    for (const t of ["Trung tâm nghỉ lễ", "Các em nghỉ Tết", "HỌC SINH NGHỈ HỌC NÊN KHÔNG CÓ BÀI TẬP BỔ TRỢ"]) expect(readCell(t), t).toEqual({ lessons: [], work: [], off: true, unread: [] });
    expect(readCell("HỌC BUỔI 9 lúc 20h\nHS nghỉ học vì ốm xem lại record")).toMatchObject({ lessons: [{ n: 9, start: "20:00" }], off: false });
    expect(readCell("HS nghỉ học buổi trước xem lại record").off).toBe(false);
    expect(readCell("Bạn nào nghỉ học tuần trước nộp bù Workbook").off).toBe(false);
  });
});

describe("datedRows", () => {
  it("dates each row by its day's name; a Sunday before the other days is the one before that Monday", () => {
    const dates = (...days: string[]): string[] => datedRows(days.map((day) => ({ day })), "2026-12-28").map((r) => r.date);
    expect(dates("Thứ 2", "Thứ 4", "T5", "CN")).toEqual(["2026-12-28", "2026-12-30", "2026-12-31", "2027-01-03"]);
    expect(dates("CN", "Thứ 2", "Thứ 7", "Chủ nhật")).toEqual(["2026-12-27", "2026-12-28", "2027-01-02", "2027-01-03"]);
    expect(dates("Ngày", "Thứ 3 (29/12)", "")).toEqual(["2026-12-29"]);
  });
});

describe("a cell over several days", () => {
  const TITLE = "KẾ HOẠCH TUẦN 13 LỚP B2.4 (28/12 - 3/1)";
  /** The plan of `week()` with one cell from Thursday (row 5) or Friday (row 6) down to Sunday. */
  const over = (row: number, text: string) => {
    const rows = week(TITLE, "HỌC BUỔI 13 lúc 20h");
    for (let r = row; r <= 8; r++) (rows[r] as string[])[2] = r === row ? text : "";
    return parsePlanTab(rows, "2026-12-27", { joined: [{ row, col: 2, rows: 9 - row }, { row: 0, col: 1, rows: 2 }] }).weeks;
  };

  it("is every day's when it says the class is off, and no longer the cell of its first day", () => {
    const days = over(5, "NGHỈ TẾT DƯƠNG LỊCH")[0]?.days ?? [];
    expect(days.map((d) => d.off)).toEqual([false, false, false, true, true, true, true]);
    expect(days.slice(3)).toEqual(["2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"].map((date, i) => ({
      date, label: ["Thứ 5", "Thứ 6", "Thứ 7", "CN"][i], text: "NGHỈ TẾT DƯƠNG LỊCH", lessons: [], work: [], off: true, unread: [], ...(i === 0 ? {} : { under: true }),
    })));
    expect(days[1]?.at).toEqual({ row: 3, col: 2 });
  });

  it("gives its lesson and its work once, on the first day, and is copied as one", () => {
    const weeks = over(6, "HỌC BUỔI 14 lúc 20h\nNộp Shadowing");
    expect(dueWork(weeks[0]?.days ?? []).map((w) => `${w.date} ${w.kind}`)).toEqual(["2026-12-28 shadowing", "2026-12-31 workbook", "2027-01-01 shadowing"]);
    expect(weeks[0]?.days.flatMap((d) => d.lessons)).toHaveLength(2);
    const next = nextWeekOf(weeks, "2027-01-04", { cycleLength: 24, cancelled: () => false, off: () => undefined });
    expect(next?.rows.slice(-3).map((r) => r[1])).toEqual(["HỌC BUỔI 16 lúc 20h\nNộp Shadowing", "", ""]);
  });
});

describe("freeDays", () => {
  const free = (...cells: string[]): number[] => {
    const days = cells.map((text, i) => ({ date: `2026-12-2${i + 1}`, text, off: readCell(text).off }));
    return days.flatMap((d, i) => (freeDays(days).has(d.date) ? [i] : []));
  };

  it("takes a holiday and three days off in a row, not a lesson called off", () => {
    expect(free("Nộp Shadowing", "Nghỉ học (GV ốm)", "Nạp BT wb", "Nghỉ", "Nghỉ học", "")).toEqual([]);
    expect(free("Nghỉ giữa khóa (bắt đầu đợt 2 vào tuần sau)", "Nộp TAK12")).toEqual([]);
    expect(free("Nghỉ lễ\nGV thống kê bài", "Nộp TAK12", "Nghỉ học (trùng lịch nghỉ lễ 2-9)", "NGHỈ LỄ 2/9")).toEqual([0, 2, 3]);
    expect(free("Nộp TAK12", "Nghỉ học", "Nghỉ", "Lớp nghỉ", "Nộp bài bù sau Tết")).toEqual([1, 2, 3]);
  });
});

describe("parsePlanTab", () => {
  it("reads every header spelling by its dates, whatever the column", () => {
    const { weeks, problems } = read(
      week("KẾ HOACH TUẦN 10 LỚP B2.6 ( 7/12- 13/12)", "HỌC BUỔI 10 lúc 20h", { intro: ["Đợt học thứ 2", "Ngày"] }),
      week("KẾ HOẠCH TUẦN 11 (Từ 14/12 đến 20/12/2026)", "HỌC BUỔI 11 lúc 20h"),
      week("KẾ HOẠCH TUẦN 12 LỚP B2.6 (21/12 - 27/12)", "HỌC BUỔI 12 lúc 20h"),
    );
    expect(weeks.map((w) => [w.monday, w.number, w.days.find((d) => d.lessons.length > 0)?.lessons[0]?.n])).toEqual([["2026-12-07", 10, 10], ["2026-12-14", 11, 11], ["2026-12-21", 12, 12]]);
    expect(weeks[0]?.col).toBe(1);
    expect(problems).toEqual([]);
    expect(dueWork(weeks[2]?.days ?? [])).toEqual([
      { date: "2026-12-21", kind: "shadowing", title: "Shadowing" },
      { date: "2026-12-24", kind: "workbook", title: "Workbook" },
      { date: "2026-12-25", kind: "k12", title: "TAK12" },
    ]);
  });

  it("makes the Workbook of a Saturday-evening lesson due on Sunday of the same week, and only that one", () => {
    const due = (sat: string, sun = "") => {
      const rows = week("KẾ HOẠCH TUẦN 12 (21/12 - 27/12)", "").map((r) => (r[1] === "Thứ 7" ? ["", "Thứ 7", sat] : r[1] === "CN" ? ["", "CN", sun] : r));
      return dueWork(read(rows).weeks[0]?.days ?? []).filter((w) => w.kind === "workbook").map((w) => `${w.date} ${w.title}`);
    };
    expect(due("HỌC BUỔI 12 lúc 20h, nhận Workbook 12")).toEqual(["2026-12-24 Workbook", "2026-12-27 Workbook 12"]);
    expect(due("HỌC BUỔI 12 lúc 20h, nhận Workbook 12", "Nộp Workbook 12")).toEqual(["2026-12-24 Workbook", "2026-12-27 Workbook 12"]);
    expect(due("HỌC BUỔI 12 lúc 9h, nhận Workbook 12")).toEqual(["2026-12-24 Workbook"]);
    expect(due("", "HỌC BUỔI 12 lúc 20h, nhận Workbook 12")).toEqual(["2026-12-24 Workbook"]);
  });

  it("goes by the real dates when a range is mistyped, and says what it should be", () => {
    const { weeks, problems } = read(
      week("KẾ HOẠCH TUẦN 9 (2/11 - 7/11)", "HỌC BUỔI 9 lúc 20h"),
      week("KẾ HOẠCH TUẦN 10 (8/11 - 15/11)", "HỌC BUỔI 10 lúc 20h"),
    );
    expect(weeks.map((w) => w.monday)).toEqual(["2026-11-02", "2026-11-09"]);
    expect(texts(problems)).toEqual([
      "tuần 9 ghi “2/11 - 7/11”, chắc là 02/11 - 08/11 phải không ạ?",
      "tuần 10 ghi “8/11 - 15/11”, chắc là 09/11 - 15/11 phải không ạ?",
    ]);
  });

  it("counts on over a repeated or skipped number, says it once, then follows the teacher", () => {
    const { weeks, problems } = read(
      week("KẾ HOẠCH TUẦN 10 (30/11 - 6/12)", "HỌC BUỔI 10 lúc 20h"),
      week("KẾ HOẠCH TUẦN 10 (7/12 - 13/12)", "HỌC BUỔI 11 lúc 20h"),
      week("KẾ HOẠCH TUẦN 12 (14/12 - 20/12)", "HỌC BUỔI 13 lúc 20h"),
      week("KẾ HOẠCH TUẦN 13 (21/12 - 27/12)", "HỌC BUỔI 14 lúc 20h"),
    );
    expect(weeks.map((w) => [w.number, w.days[1]?.lessons[0]?.n])).toEqual([[10, 10], [11, 11], [12, 12], [13, 14]]);
    expect(texts(problems)).toEqual(["bảng 07/12 - 13/12 ghi tuần 10, em đếm thì là tuần 11 phải không ạ?", "Thứ 3 (15/12) ghi buổi 13, em đếm thì là buổi 12 phải không ạ?"]);
  });

  it("takes a holiday week, a break without a table, a cancelled lesson and a new stage as they are", () => {
    const holiday = week("KẾ HOẠCH TUẦN 2 (5/10 - 11/10)", "Nghỉ học (cả lớp đi dã ngoại)");
    const { problems } = parsePlanTab(
      [
        week("KẾ HOẠCH TUẦN 23 (28/9 - 4/10)", "HỌC BUỔI 24 lúc 20h"),
        week("KẾ HOẠCH TUẦN 1 (5/10 - 11/10)", "HỌC BUỔI 1 lúc 20h"),
        week("KẾ HOẠCH TUẦN 2 (12/10 - 18/10)", holiday[3]?.[2] ?? ""),
        week("KẾ HOẠCH TUẦN 3 (2/11 - 8/11)", "HỌC BUỔI 2 lúc 20h"),
        week("KẾ HOẠCH TUẦN 4 (9/11 - 15/11)", "HỌC BUỔI 2 lúc 20h"),
      ].flat(),
      TODAY,
      { cancelled: (d) => d === "2026-11-03" },
    );
    expect(problems).toEqual([]);
  });

  it("starts to count again where the header names a new stage, whatever the lesson", () => {
    const { weeks, problems } = read(week("KẾ HOẠCH TUẦN 11 (14/12 - 20/12)", "HỌC BUỔI 11 lúc 20h"), week("ĐỢT 2: KẾ HOẠCH TUẦN 1 (21/12 - 27/12)", "HỌC BUỔI 12 lúc 20h"));
    expect(weeks.map((w) => [w.monday, w.number])).toEqual([["2026-12-14", 11], ["2026-12-21", 1]]);
    expect(problems).toEqual([]);
  });

  it("follows the lower of two tables for one week", () => {
    const { weeks, problems } = read(week("KẾ HOẠCH TUẦN 12 (21/12 - 27/12)", "HỌC BUỔI 12 lúc 20h"), week("KẾ HOẠCH TUẦN 12 (21/12 - 27/12)", "HỌC BUỔI 12 lúc 19h"));
    expect(weeks).toHaveLength(1);
    expect(weeks[0]?.days[1]?.lessons).toEqual([{ n: 12, start: "19:00" }]);
    expect(problems).toHaveLength(1);
  });

  it("takes a year typed last year and a week over New Year", () => {
    const { weeks } = read(week("KẾ HOẠCH TUẦN 14 (28/12 - 3/1)", "HỌC BUỔI 13 lúc 20h"), week("KẾ HOẠCH TUẦN 15 (4/1 - 10/1/2026)", "HỌC BUỔI 14 lúc 20h"));
    expect(weeks.map((w) => w.monday)).toEqual(["2026-12-28", "2027-01-04"]);
  });
});

describe("statsHeaderProblems", () => {
  it("compares the steps inside one stage, not the numbers", () => {
    const plan = read(week("KẾ HOẠCH TUẦN 10 (7/12 - 13/12)", "HỌC BUỔI 10 lúc 20h"), week("KẾ HOẠCH TUẦN 11 (14/12 - 20/12)", "HỌC BUỔI 11 lúc 20h"), week("KẾ HOẠCH TUẦN 12 (21/12 - 27/12)", "HỌC BUỔI 12 lúc 20h")).weeks;
    const heads = (...h: string[]) => texts(statsHeaderProblems([["Họ và tên", ...h]], plan, TODAY));
    expect(heads("Tuần 34 (7/12 - 13/12)", "", "Tuần 35 (14/12 - 20/12", "Tuần 36 (21/12 - 27/12)")).toEqual([]);
    expect(heads("Tuần 34 (7/12 - 13/12)", "Tuần 34 (14/12 - 20/12)")).toEqual(["bảng thống kê ghi tuần 34 cho 14/12 - 20/12, tuần trước đó là tuần 34, chắc là tuần 35 phải không ạ?"]);
    expect(heads("Tuần 34 (7/12 - 12/12)")).toEqual(["bên bảng thống kê, tuần 34 ghi “7/12 - 12/12”, chắc là 07/12 - 13/12 phải không ạ?"]);
  });
});

describe("nextWeekOf", () => {
  const o = (x: Partial<NextWeekOptions> = {}): NextWeekOptions => ({ cycleLength: 24, cancelled: () => false, off: () => undefined, ...x });
  const copy = (blocks: string[][][], x: Partial<NextWeekOptions> = {}) => {
    const n = nextWeekOf(read(...blocks).weeks, "2026-12-28", o(x));
    return n && { header: n.header, tue: n.rows.find((r) => r[0] === "Thứ 3")?.[1], newStage: n.newStage, intro: n.rows[0]?.[0] };
  };
  const w11 = week("KẾ HOẠCH TUẦN 11 LỚP B1.9 ( 14/12- 20/12)", "HỌC BUỔI 11 lúc 20h\nNhận BT Workbook 11 + Nộp vở ghi buổi 10");

  it("counts the week and the lesson on and writes the real dates, in the class's own words", () => {
    expect(copy([w11, week("KẾ HOẠCH TUẦN 12 LỚP B1.9 ( 21/12- 27/12)", "HỌC BUỔI 12 lúc 20h\nNhận BT Workbook 12 + Nộp vở ghi buổi 11")])).toEqual({
      header: "KẾ HOẠCH TUẦN 13 LỚP B1.9 ( 28/12- 03/01)", tue: "HỌC BUỔI 13 lúc 20h\nNhận BT Workbook 13 + Nộp vở ghi buổi 12", newStage: false, intro: "Ngày",
    });
  });

  it("goes past a break and an exam week to the last normal one", () => {
    expect(copy([w11, week("KẾ HOẠCH TUẦN 12 (21/12 - 27/12)", "Nghỉ học (nghỉ lễ)")])).toMatchObject({ header: "KẾ HOẠCH TUẦN 13 LỚP B1.9 ( 28/12- 03/01)", tue: expect.stringContaining("HỌC BUỔI 12 lúc 20h") as string });
    expect(copy([w11, week("KẾ HOẠCH TUẦN 12 (21/12 - 27/12)", "HỌC BUỔI 12 lúc 20h\nKiểm tra giữa kỳ")])?.tue).toContain("HỌC BUỔI 13 lúc 20h");
  });

  it("does not use up the number of a lesson called off, and leaves out a day in a break", () => {
    const w12 = week("KẾ HOẠCH TUẦN 12 (21/12 - 27/12)", "HỌC BUỔI 12 lúc 20h");
    expect(copy([w11, w12], { cancelled: (d) => d === "2026-12-22" })?.tue).toContain("HỌC BUỔI 12 ");
    expect(copy([w11, w12], { off: (d) => (d === "2026-12-29" ? "nghỉ Tết" : undefined) })?.tue).toBe("Nghỉ học (nghỉ Tết)");
  });

  it("starts a new stage after the last lesson of the course", () => {
    expect(copy([week("KẾ HOẠCH TUẦN 26 (21/12 - 27/12)", "HỌC BUỔI 24 lúc 20h", { intro: ["Đợt học thứ 2", "Ngày"] })])).toEqual({ header: "KẾ HOẠCH TUẦN 1 (28/12 - 03/01)", tue: "HỌC BUỔI 1 lúc 20h", newStage: true, intro: "Đợt học thứ 3" });
    expect(copy([week("ĐỢT 2: KẾ HOẠCH TUẦN 26 (21/12 - 27/12)", "HỌC BUỔI 24 lúc 20h")])?.header).toBe("ĐỢT 3: KẾ HOẠCH TUẦN 1 (28/12 - 03/01)");
    expect(copy([week("ĐỢT 2: KẾ HOẠCH TUẦN 1 (21/12 - 27/12)", "HỌC BUỔI 1 lúc 20h")])?.header).toBe("ĐỢT 2: KẾ HOẠCH TUẦN 2 (28/12 - 03/01)");
  });

  it("has nothing to copy without a lesson week", () => {
    expect(copy([])).toBeUndefined();
  });
});
