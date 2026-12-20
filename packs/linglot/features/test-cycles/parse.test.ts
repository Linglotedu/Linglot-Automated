import { describe, expect, it } from "vitest";
import { parseExamAnswer } from "./parse.js";

const says = (t: string) => parseExamAnswer(t)?.says;

describe("a teacher's answer about an exam", () => {
  it.each([
    ["thi luôn em", { what: "keep" }],
    ["Thi luôn nhé", { what: "keep" }],
    ["vâng, giữ lịch này em nhé", { what: "keep" }],
    ["không dời đâu", { what: "keep" }],
    ["đúng rồi ạ", { what: "yes" }],
    ["ok em", { what: "yes" }],
    ["chưa biết em ạ", { what: "unknown" }],
    ["để cô xem đã", { what: "unknown" }],
    ["buổi 14", { what: "session", n: 14 }],
    ["dời sang buổi 14 nhé em", { what: "session", n: 14 }],
    ["thi giữa kỳ buổi 14", { what: "session", n: 14 }],
    ["ngày 5/1 em nhé", { what: "date", d: 5, m: 1 }],
    ["dời sang thứ 3 ngày 5/1", { what: "date", d: 5, m: 1 }],
    ["dời sang tuần sau nữa", { what: "week", ahead: 2, moved: true }],
    ["tuần sau thi luôn", { what: "week", ahead: 1, moved: false }],
    ["dời sang tuần sau em ạ", { what: "week", ahead: 1, moved: true }],
    ["lùi lại 1 tuần", { what: "later", weeks: 1 }],
    ["dời em ạ", { what: "move" }],
    ["đề xong rồi em", { what: "paper" }],
    ["cô soạn xong đề rồi", { what: "paper" }],
    ["xong rồi ạ", { what: "paper" }],
  ])("%s", (text, want) => expect(says(text)).toEqual(want));

  it.each(["chưa em ơi", "đợi cô chút", "buổi 14 cô nghỉ nhé", "tối nay lớp học bình thường", "đề chưa xong em ạ", "cô gửi báo cáo rồi", "thi thử tuần sau được không em?", "link buổi 14 đây ạ", ""])("is not one: %s", (text) =>
    expect(parseExamAnswer(text)).toBeUndefined());

  it("knows which exam is named, and which words need a question before them", () => {
    expect(parseExamAnswer("B1.9 thi cuối kỳ buổi 23 ạ")).toEqual({ kind: "final", clear: true, says: { what: "session", n: 23 } });
    expect(parseExamAnswer("buổi 14")?.clear).toBe(false);
    expect(parseExamAnswer("chưa biết")?.clear).toBe(false);
    expect(parseExamAnswer("xong rồi")?.clear).toBe(false);
    expect(parseExamAnswer("dời sang buổi 14")?.clear).toBe(true);
  });
});
