import { describe, expect, it } from "vitest";
import { absentIn, lessonIn } from "./lesson-tabs.js";

const ROSTER = [{ id: "khoi", name: "Phạm Minh Khôi" }, { id: "an", name: "Nguyễn Bảo An" }, { id: "han", name: "Trần Gia Hân" }];

describe("the class file about one lesson", () => {
  const list = [
    ["DANH SÁCH LỚP"],
    ["STT", "Họ và tên", "15/12", "18/12/2026", "22/12"],
    ["1", "Phạm Minh Khôi", "x", "vắng", ""],
    ["2", "Nguyễn Bảo An", "Vào muộn", "x", ""],
    ["3", "Trần Gia Hân", "Nghỉ ốm", "V", ""],
  ];
  it("reads who was absent; an unclear mark and an empty column say nothing", () => {
    expect(absentIn(list, "2026-12-15", ROSTER)).toEqual(["han"]);
    expect(absentIn(list, "2026-12-18", ROSTER)).toEqual(["khoi", "han"]);
    expect(absentIn(list, "2026-12-22", ROSTER)).toBeUndefined();
    expect(absentIn(list, "2026-12-25", ROSTER)).toBeUndefined();
    expect(absentIn([["a", "b"]], "2026-12-15", ROSTER)).toBeUndefined();
  });

  it("reads ok / no per session, by date", () => {
    const okNo = [["DANH SÁCH HỌC SINH B1.9"], ["Thứ tự buổi", "", "1", "2"], ["STT", "Họ và tên", "15/12", "18/12"], ["1", "Phạm Minh Khôi", "ok", "no"], ["2", "Nguyễn Bảo An", "no", "ok"], ["3", "Trần Gia Hân", "ok", "ok"]];
    expect(absentIn(okNo, "2026-12-15", ROSTER, { n: 1, held: true })).toEqual(["an"]);
    expect(absentIn(okNo, "2026-12-18", ROSTER, { n: 2, held: true })).toEqual(["khoi"]);
  });

  it("reads checkboxes by the session number when the date row is empty; FALSE is an absence only for a lesson already held", () => {
    const boxes = [["DANH SÁCH HỌC SINH B1.9"], ["Thứ tự buổi", "", "1", "2", "3"], ["STT", "Họ và tên", "", "", ""], ["1", "Phạm Minh Khôi", "TRUE", "FALSE", "FALSE"], ["2", "Nguyễn Bảo An", "TRUE", "TRUE", "FALSE"], ["3", "Trần Gia Hân", "FALSE", "TRUE", "FALSE"]];
    expect(absentIn(boxes, "2026-12-15", ROSTER, { n: 1, held: true })).toEqual(["han"]);
    expect(absentIn(boxes, "2026-12-18", ROSTER, { n: 2, held: true })).toEqual(["khoi"]);
    // Lesson 3 is still to come: its empty boxes say nothing.
    expect(absentIn(boxes, "2026-12-22", ROSTER, { n: 3, held: false })).toBeUndefined();
    // Without the number, a column with no date is not this lesson's.
    expect(absentIn(boxes, "2026-12-18", ROSTER, { held: true })).toBeUndefined();
  });

  it("reads what was taught: one row per lesson, or a block under the date", () => {
    const table = [["Buổi", "Ngày", "Nội dung bài học", "BTVN", "Link record"], ["9", "15/12", "Unit 4: thì quá khứ", "Workbook trang 30", "https://zoom.us/rec/share/a1"], ["10", "18/12", "Unit 5", "", ""]];
    expect(lessonIn(table, "2026-12-15")).toEqual({ content: "Unit 4: thì quá khứ", homework: "Workbook trang 30", recordingUrl: "https://zoom.us/rec/share/a1" });
    expect(lessonIn(table, "2026-12-18")).toEqual({ content: "Unit 5" });
    const blocks = [["Buổi 9 ngày 15/12"], ["1. Sĩ số: 4/4"], ["2. Nội dung: Unit 4"], ["3. Bài tập: Workbook"], ["Nội dung buổi sau: Unit 5"], ["Buổi 10 ngày 18/12"], ["Nội dung", "", "Unit 5 đọc"]];
    expect(lessonIn(blocks, "2026-12-15")).toEqual({ content: "Unit 4", homework: "Workbook" });
    expect(lessonIn(blocks, "2026-12-18")).toEqual({ content: "Unit 5 đọc" });
    expect(lessonIn(blocks, "2026-12-22")).toEqual({});
    const template = [["BÁO CÁO BUỔI HỌC LỚP B2.11, BUỔI 1 - ĐỢT 2 (22/12)"], ["1. Sĩ số", "11/11", "Vắng: 0"], ["2. Nội dung học", "Unit 9 - Vocab"], ["3. Dặn dò về nhà", "Ghi từ mới vào vở"], ["4. Buổi học tiếp theo"], ["Nội dung dự kiến", "Unit 10"]];
    expect(lessonIn(template, "2026-12-22")).toEqual({ content: "Unit 9 - Vocab", homework: "Ghi từ mới vào vở" });
    expect(lessonIn(template.filter((r) => !r[0]?.startsWith("2.")), "2026-12-22")).toEqual({ homework: "Ghi từ mới vào vở" });
  });
});
