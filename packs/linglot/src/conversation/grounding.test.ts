import { describe, expect, it } from "vitest";
import type { Bi } from "@linglot/core";
import { checkFamilyReply, ungrounded } from "./grounding.js";

const facts = {
  student: "Hiền",
  classId: "B2.2",
  week: "21/12–27/12",
  assignments: [
    { kind: "Workbook", status: "handed in" },
    { kind: "K12", status: "missing", due: "thứ 5, 24/12", dueEn: "Thursday 24/12" },
  ],
};
const template: Bi = {
  vi: "Dạ tuần 21/12–27/12, Hiền đã nộp Workbook; còn thiếu K12 (hạn thứ 5, 24/12) ạ.",
  en: "For the week 21/12–27/12, Hiền has handed in Workbook; still has to hand in K12 (due Thursday 24/12).",
};

const said = `${template.vi}\n${template.en}`;
/** What the check says of a reply made from the facts above. */
const check = (reply: string): string | undefined => ungrounded(reply, facts, said);

describe("a reply made from a tool's facts", () => {
  it("accepts a reply whose every fact is in the facts, in either language", () => {
    expect(check("Dạ tuần này Hiền đã nộp Workbook rồi, chỉ còn K12 hạn thứ 5 (24/12) thôi ạ.")).toBeUndefined();
    expect(check("This week Hiền has handed in the Workbook; only K12 is left, due Thursday 24/12.")).toBeUndefined();
  });

  it("refuses an invented date, weekday, time, class or mark", () => {
    for (const reply of [
      "Dạ Hiền còn thiếu K12, hạn 25/12 ạ.", "Dạ Hiền còn thiếu K12, hạn thứ 6 ạ.", "Dạ Hiền còn thiếu K12, hạn 23:59 thứ 5 ạ.",
      "Dạ lớp B2.3 còn thiếu K12 ạ.", "Hiền still has to hand in K12 by Friday.", "Dạ Hiền được 9 điểm ạ.",
    ]) expect(check(reply), reply).toBeDefined();
  });

  it("leaves the wording to him: names, counts and hints need no source", () => {
    for (const reply of ["Dạ Hiền còn thiếu 1 bài thôi ạ, là K12.", "Em là Vinh ạ.", "Câu thứ 3 em xem lại thì Past Simple nhé.", "Chuyện gia hạn em chuyển cô giáo rồi ạ."]) expect(check(reply), reply).toBeUndefined();
  });

  it("says back a day, a date or an hour the family named, never a mark, an amount, a class or a link they name", () => {
    const heard = "thứ 7 ngày 26/12 lúc 19h cháu xin nghỉ ạ, cháu lớp B2.3, được 9 điểm, đóng 900k rồi, https://example.test/sach-b1";
    for (const reply of ["Dạ em báo cô thứ 7 con nghỉ rồi ạ.", "Dạ 26/12 lúc 19:00 con nghỉ ạ."]) expect(ungrounded(reply, facts, said, heard), reply).toBeUndefined();
    for (const reply of ["Dạ con được 9 điểm ạ.", "Dạ nhà mình đóng 900k rồi ạ.", "Dạ con học lớp B2.3 ạ.", "Dạ link https://example.test/sach-b1 ạ."]) expect(ungrounded(reply, facts, said, heard), reply).toBeDefined();
  });

  it("knows an hour and a weekday however they are written", () => {
    const f = { lesson: "thứ năm lúc 20:00", price: "900.000 đồng", mark: "8,5" };
    for (const reply of ["Dạ lớp học thứ 5 lúc 20h ạ.", "The lesson is on Thursday at 8 pm.", "Dạ con được 8.5 điểm ạ.", "Dạ tiền sách là 900k ạ."]) expect(ungrounded(reply, f, ""), reply).toBeUndefined();
    for (const reply of ["Dạ lớp học thứ 5 lúc 8h ạ.", "The lesson is on Thursday at 8 am.", "Dạ lớp học chủ nhật ạ.", "Dạ tiền sách là 90k ạ."]) expect(ungrounded(reply, f, ""), reply).toBeDefined();
  });

  it("knows the facts of every tool, also when two bring one of the same name", () => {
    const both = [{ week: "tuần này", due: "24/12" }, { week: "tuần trước", due: "17/12" }];
    const of = (reply: string): string | undefined => checkFamilyReply({ reply, facts: both, said: "", heard: "" });
    expect(of("Dạ tuần này hạn 24/12, tuần trước hạn 17/12 ạ.")).toBeUndefined();
    expect(of("Dạ tuần trước hạn 18/12 ạ.")).toBe("date 18/12");
  });

  it("accepts a link only when the facts hold it exactly", () => {
    const f = { link: "https://example.test/sach-b2" };
    const t: Bi = { vi: "Dạ file sách ở đây ạ.", en: "The book files are here." };
    expect(ungrounded("Dạ file sách ở https://example.test/sach-b2 ạ.", f, t.vi)).toBeUndefined();
    expect(ungrounded("Dạ file sách ở https://example.test/sach-b1 ạ.", f, t.vi)).toMatch(/^link/);
  });
});

describe("a reply no tool answered", () => {
  /** What the check says when no tool brought any data. */
  const bare = (reply: string, heard: string, plain = ""): string | undefined => checkFamilyReply({ reply, heard, said: plain, facts: undefined });

  it("refuses every fact of the centre, also one the family has just named", () => {
    const heard = "Tối thứ 5 lớp B2.2 học lúc 20h ngày 24/12 phải không, con được 8,5 điểm, học phí 900k, sách ở https://example.test/sach-b2";
    for (const reply of [
      "Tối thứ 5 lớp vẫn học nhé.", "Lớp học lúc 20h ạ.", "Buổi tới là 24/12 ạ.", "Con học lớp B2.2 ạ.", "Con được 8,5 điểm ạ.", "Học phí là 900k ạ.", "Sách ở https://example.test/sach-b2 ạ.",
    ]) for (const said of [heard, ""]) expect(bare(reply, said), reply).toBeDefined();
  });

  it("lets a homework hint and a thank-you through, and what a tool said in plain words", () => {
    const heard = "Thầy ơi câu 2 làm sao ạ: She ___ (go) to school yesterday";
    expect(bare("Em nhìn chữ \"yesterday\" ở câu 2 xem câu nói về lúc nào, rồi nhớ dạng quá khứ của \"go\" nhé.", heard)).toBeUndefined();
    expect(bare("Thầy là trợ giảng tự động của Linglot, hỗ trợ con học ạ.", "đây là bot à")).toBeUndefined();
    expect(bare("Lớp mình học thứ 5 lúc 20h nhé.", "mấy giờ học ạ", "Lớp học tối thứ 5, 20:00.")).toBeUndefined();
  });
});
