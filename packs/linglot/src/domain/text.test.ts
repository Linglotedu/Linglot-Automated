import { describe, expect, it } from "vitest";
import { cronAt, looksLikeReport, parseHm, zoomUrlIn } from "./text.js";

describe("parseHm and cronAt", () => {
  it("reads HH:mm and refuses anything else", () => {
    expect(parseHm("20:00")).toEqual({ h: 20, m: 0 });
    expect(parseHm("7:05")).toEqual({ h: 7, m: 5 });
    for (const bad of ["24:00", "20:60", "20h", "", "2000"]) expect(() => parseHm(bad)).toThrow();
  });

  it("gives a daily cron at that Vietnam time", () => {
    expect(cronAt("00:05")).toBe("5 0 * * *");
    expect(cronAt("20:30")).toBe("30 20 * * *");
  });
});

describe("zoomUrlIn", () => {
  it("finds a Zoom link in a message, without the punctuation after it", () => {
    expect(zoomUrlIn("Link học tối nay: https://us06web.zoom.us/j/1234567890?pwd=abcDEF.1 nhé.")).toBe("https://us06web.zoom.us/j/1234567890?pwd=abcDEF.1");
    expect(zoomUrlIn("(https://zoom.us/j/111222333)")).toBe("https://zoom.us/j/111222333");
    expect(zoomUrlIn("Link: zoom.us/j/111222333")).toBe("zoom.us/j/111222333");
  });

  it("finds a Google Meet room too: classes run on Zoom and on Meet", () => {
    expect(zoomUrlIn("Link phòng học: https://meet.google.com/abc-defg-hij.")).toBe("https://meet.google.com/abc-defg-hij");
    expect(zoomUrlIn("meet.google.com/abc-defg-hij nhé")).toBe("meet.google.com/abc-defg-hij");
  });

  it("ignores other links and look-alike hosts", () => {
    expect(zoomUrlIn("https://drive.google.com/file/d/abc")).toBeUndefined();
    expect(zoomUrlIn("https://meet.google.com.example.com/abc-defg-hij")).toBeUndefined();
    expect(zoomUrlIn("https://evilmeet.google.com/abc-defg-hij")).toBeUndefined();
    expect(zoomUrlIn("https://notzoom.us.example.com/j/1")).toBeUndefined();
    expect(zoomUrlIn("tối nay học zoom nhé")).toBeUndefined();
  });
});

describe("looksLikeReport", () => {
  const full = [
    "BÁO CÁO BUỔI HỌC 5 - LỚP B2.2",
    "1. Sĩ số: 10/12 (vắng: Phạm Minh Hiền, Lê Bảo An)",
    "2. Nội dung: Unit 3 - Reading",
    "3. Bài tập về nhà: Workbook trang 20-21",
    "4. Link record: https://zoom.us/rec/share/abc  Passcode: x1y2",
    "5. Buổi sau: Unit 3 - Listening",
  ].join("\n");

  it("counts the five sections of the GV CHÍNH format and notes the heading", () => {
    const r = looksLikeReport(full);
    expect(r.score).toBe(5);
    expect(r.sections).toEqual(["heading", "headcount", "content", "homework", "recording", "next"]);
  });

  it("reads text in NFD and without diacritics the same way", () => {
    expect(looksLikeReport(full.normalize("NFD"))).toEqual(looksLikeReport(full));
    expect(looksLikeReport("bao cao buoi hoc\nsi so 8/9\nnoi dung: unit 2").sections).toEqual(["heading", "headcount", "content"]);
  });

  it("reads the English section names", () => {
    expect(looksLikeReport("Attendance: 8/9\nContent: Unit 2\nHomework: p. 10\nRecording: link\nNext lesson: Unit 3").score).toBe(5);
  });

  it("scores an ordinary message low", () => {
    expect(looksLikeReport("Cô ơi tối nay con xin nghỉ ạ").score).toBe(0);
  });
});
