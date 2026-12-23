import { describe, expect, it } from "vitest";
import { parseReport, reportHeadingOf } from "./report-parse.js";

/** Invented reports in the GV CHÍNH format (names, links and passcodes are made up). */
const FULL = [
  "BÁO CÁO BUỔI HỌC 5 – LỚP B2.2 – 21/12/2026",
  "1. Sĩ số: 8/10 (vắng: Trần Minh Khoa, Lê Thu Hà)",
  "2. Nội dung: Unit 5 – Reading: skimming and scanning",
  "3. Bài tập về nhà: Workbook trang 40–41; K12 bài 5",
  "4. Record: https://us02web.zoom.us/rec/share/AbC123xyz Passcode: Xy7#k2",
  "5. Buổi sau: Unit 5 – Listening",
  "Nhận xét:",
  "- Phạm Minh Hiền: ⭐⭐⭐⭐⭐ Phát biểu tích cực",
  "- Đỗ Gia Bảo: ⭐⭐⭐⭐ Cần luyện phát âm",
  "- Vũ Ngọc Lan ⭐⭐⭐",
  "Cảm ơn các em!",
].join("\n");

/** Decomposed (NFD) text, no numbering, a separate absentee line and passcode line, "4 sao" ratings. */
const NFD = [
  "Báo cáo buổi học lớp B1.7",
  "Sĩ số: 9/9",
  "Vắng: không",
  "Nội dung bài học: Unit 3 – Vocabulary: travel",
  "Dặn dò: K12 bài 6",
  "Link record: https://zoom.us/rec/play/Qq-12_ab",
  "Pass: 77aa",
  "Buổi học sau: Unit 3 – Speaking",
  "Nguyễn Hải Đăng: 4 sao – tiến bộ tốt",
].join("\n").normalize("NFD");

/** No recording link, labels without colons, a bullet continuation and one line nobody can read. */
const NO_RECORDING = [
  "Báo cáo buổi dạy lớp IE9 ngày 23/12",
  "Sĩ số 5/6, vắng Hoàng Anh Thư",
  "Nội dung - Writing task 1: line graphs",
  "BTVN - Workbook p.12",
  "- K12 lesson 3",
  "Buổi sau: Writing task 2",
  "abc xyz chưa rõ",
  "Lê Quốc Việt ★★★★ viết tốt",
].join("\n");

describe("parseReport", () => {
  it("reads every section of a full report", () => {
    expect(parseReport(FULL)).toEqual({
      headcount: { present: 8, total: 10 },
      absentees: ["Trần Minh Khoa", "Lê Thu Hà"],
      content: "Unit 5 – Reading: skimming and scanning",
      homework: "Workbook trang 40–41; K12 bài 5",
      recordingUrl: "https://us02web.zoom.us/rec/share/AbC123xyz",
      passcode: "Xy7#k2",
      nextLesson: "Unit 5 – Listening",
      ratings: [
        { name: "Phạm Minh Hiền", stars: 5, comment: "Phát biểu tích cực" },
        { name: "Đỗ Gia Bảo", stars: 4, comment: "Cần luyện phát âm" },
        { name: "Vũ Ngọc Lan", stars: 3 },
      ],
      workbookNamed: true,
      unparsed: [],
    });
  });

  it("reads decomposed (NFD) text and gives its values back composed (NFC)", () => {
    expect(parseReport(NFD)).toEqual({
      headcount: { present: 9, total: 9 },
      absentees: [],
      content: "Unit 3 – Vocabulary: travel",
      homework: "K12 bài 6",
      recordingUrl: "https://zoom.us/rec/play/Qq-12_ab",
      passcode: "77aa",
      nextLesson: "Unit 3 – Speaking",
      ratings: [{ name: "Nguyễn Hải Đăng", stars: 4, comment: "tiến bộ tốt" }],
      workbookNamed: false,
      unparsed: [],
    });
  });

  it("leaves out the recording when there is none and keeps the lines it cannot read", () => {
    expect(parseReport(NO_RECORDING)).toEqual({
      headcount: { present: 5, total: 6 },
      absentees: ["Hoàng Anh Thư"],
      content: "Writing task 1: line graphs",
      homework: "Workbook p.12\n- K12 lesson 3",
      nextLesson: "Writing task 2",
      ratings: [{ name: "Lê Quốc Việt", stars: 4, comment: "viết tốt" }],
      workbookNamed: true,
      unparsed: ["abc xyz chưa rõ"],
    });
  });

  it("reads the English report form", () => {
    const r = parseReport(
      ["LESSON REPORT 6 – CLASS B2.2 – 23/12", "1. Attendance: 7/8", "Absent: Ngô Bảo Châu and Đinh Khánh Linh", "2. Content: Unit 6", "3. Homework: workbook p.44", "4. Recording: https://zoom.us/rec/share/Zz9", "5. Next lesson: Unit 7", "Mai Phương Thảo: 5⭐ great"].join("\n"),
    );
    expect(r.headcount).toEqual({ present: 7, total: 8 });
    expect(r.absentees).toEqual(["Ngô Bảo Châu", "Đinh Khánh Linh"]);
    expect([r.content, r.homework, r.recordingUrl, r.nextLesson]).toEqual(["Unit 6", "workbook p.44", "https://zoom.us/rec/share/Zz9", "Unit 7"]);
    expect(r.ratings).toEqual([{ name: "Mai Phương Thảo", stars: 5, comment: "great" }]);
    expect(r.workbookNamed).toBe(true);
    expect(r.unparsed).toEqual([]);
  });

  it("finds an unlabelled recording link and ignores blank and decorative lines", () => {
    const r = parseReport("Nội dung: Unit 1\n\n-----\nhttps://us06web.zoom.us/rec/share/Kk1");
    expect(r.recordingUrl).toBe("https://us06web.zoom.us/rec/share/Kk1");
    expect(r.content).toBe("Unit 1");
    expect(r.unparsed).toEqual([]);
    expect(r.ratings).toEqual([]);
    expect(r.absentees).toEqual([]);
    expect(r.workbookNamed).toBe(false);
  });

  it("reads comments without stars under 'Nhận xét' as per-student comments, not unread lines", () => {
    const r = parseReport(
      [
        "BÁO CÁO BUỔI HỌC – LỚP B2.2",
        "Sĩ số: 10/10",
        "Nội dung: Unit 5",
        "Bài tập: Workbook trang 40",
        "Record: https://zoom.us/rec/share/Pp1",
        "Buổi sau: Unit 6",
        "Nhận xét:",
        "- An: tiến bộ, phát biểu tốt",
        "- Bình: cần chú ý hơn",
        "- Chi – 4 sao, đọc tốt",
        "Cả lớp hôm nay rất chăm",
        "Cảm ơn các em!",
      ].join("\n"),
    );
    expect(r.ratings).toEqual([
      { name: "An", comment: "tiến bộ, phát biểu tốt" },
      { name: "Bình", comment: "cần chú ý hơn" },
      { name: "Chi", stars: 4, comment: "đọc tốt" },
      { name: "", comment: "Cả lớp hôm nay rất chăm" },
    ]);
    expect(r.unparsed).toEqual([]);
    expect(r.nextLesson).toBe("Unit 6");
  });

  it("a comment on the label line itself, and the section ends at the next label", () => {
    const r = parseReport(["Comments: Minh: great speaking", "Next lesson: Unit 7", "abc xyz"].join("\n"));
    expect(r.ratings).toEqual([{ name: "Minh", comment: "great speaking" }]);
    expect(r.nextLesson).toBe("Unit 7");
    expect(r.unparsed).toEqual(["abc xyz"]);
  });

  it("reads the centre's own template: what the next lesson plans is not what was taught, and the ratings' title is no student", () => {
    const r = parseReport([
      "BÁO CÁO BUỔI HỌC LỚP B2.11, BUỔI 1 - ĐỢT 2 (22/12)", "1. Sĩ số\t11/11\tVắng: 0", "2. Nội dung học\tUnit 9 - Vocab", "3. Dặn dò về nhà\tGhi từ mới vào vở",
      "Recording:\t(sẽ bổ sung)", "4. Buổi học tiếp theo", "Nội dung dự kiến\tUnit 10 - các từ vựng về ăn uống", "5. ĐÁNH GIÁ HỌC SINH ⭐  -  Theo 3 tiêu chí: tập trung – tích cực",
      "Mức độ\tHọc sinh", "⭐⭐⭐⭐⭐\tMinh Anh, Bảo Châu\tCác em rất tích cực",
    ].join("\n"));
    expect(r).toMatchObject({ headcount: { present: 11, total: 11 }, absentees: [], content: "Unit 9 - Vocab", homework: "Ghi từ mới vào vở", nextLesson: "Unit 10 - các từ vựng về ăn uống", grouped: true });
    expect(r.ratings.filter((x) => x.stars !== undefined)).toEqual([]);
    expect(parseReport("Nhận xét:\nMinh Anh, Bảo Châu: ⭐⭐⭐⭐ tốt").ratings).toEqual([{ name: "Minh Anh", stars: 4, comment: "tốt" }, { name: "Bảo Châu", stars: 4, comment: "tốt" }]);
  });

  it("reads the date and the lesson number a heading names", () => {
    expect(reportHeadingOf("BÁO CÁO BUỔI HỌC 5 – LỚP B2.2 – 21/12/2026\nSĩ số: 8/10")).toEqual({ day: 21, month: 12, n: 5 });
    expect(reportHeadingOf("Báo cáo buổi dạy lớp IE9 ngày 23/12".normalize("NFD"))).toEqual({ day: 23, month: 12 });
    expect(reportHeadingOf("LESSON REPORT 6 – CLASS B2.2")).toEqual({ n: 6 });
    expect(reportHeadingOf("BÁO CÁO BUỔI HỌC – LỚP B2.2\nSĩ số: 8/10")).toEqual({});
    expect(reportHeadingOf("Sĩ số: 8/10\nNội dung: Unit 1")).toEqual({});
  });
});
