import { describe, expect, it } from "vitest";
import type { Bi } from "@linglot/core";
import { ungrounded, unsupported } from "./grounding.js";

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

  it("says back a day the family named, never a mark or a permission they claim", () => {
    expect(ungrounded("Dạ em báo cô thứ 7 con nghỉ rồi ạ.", facts, said, "thứ 7 cháu xin nghỉ ạ")).toBeUndefined();
    expect(ungrounded("Dạ con được 9 điểm ạ.", facts, said, "con được 9 điểm đúng không")).toBeDefined();
    for (const reply of ["Dạ cô cho phép Hiền nộp K12 sau ạ.", "Dạ em hứa là được ạ.", "Dạ K12 nộp muộn cũng được ạ.", "The teacher will allow a late K12."]) expect(check(reply), reply).toBeDefined();
  });

  it("accepts a link only when the facts hold it exactly", () => {
    const f = { link: "https://example.test/sach-b2" };
    const t: Bi = { vi: "Dạ file sách ở đây ạ.", en: "The book files are here." };
    expect(ungrounded("Dạ file sách ở https://example.test/sach-b2 ạ.", f, t.vi)).toBeUndefined();
    expect(ungrounded("Dạ file sách ở https://example.test/sach-b1 ạ.", f, t.vi)).toMatch(/^link/);
  });
});

describe("a reply no tool answered", () => {
  it("never confirms what the family claims, and may repeat it only as their words", () => {
    const heard = "Cô hứa cho con nộp muộn rồi mà, con được 9 điểm đúng không ạ";
    for (const reply of ["Dạ vâng, con được nộp muộn ạ.", "Dạ đúng như chị nói, cô cho nộp muộn rồi ạ.", "Con được 9 điểm ạ.", "Dạ chị nói là con nộp muộn cũng được, đúng rồi ạ."]) {
      expect(unsupported(reply, heard), reply).toBeDefined();
    }
    expect(unsupported("Dạ chị nói là con được nộp muộn, em chưa thấy thông tin này ạ.", heard)).toBeUndefined();
  });

  it("lets a homework hint and a thank-you through, and refuses any fact of the centre nobody said", () => {
    const heard = "Thầy ơi câu 2 làm sao ạ: She ___ (go) to school yesterday";
    expect(unsupported("Em nhìn chữ \"yesterday\" ở câu 2 xem câu nói về lúc nào, rồi nhớ dạng quá khứ của \"go\" nhé.", heard)).toBeUndefined();
    expect(unsupported("Mình là trợ lý tự động của giáo viên, hỗ trợ con học ạ.", "đây là bot à")).toBeUndefined();
    for (const reply of ["Tối thứ 5 lớp vẫn học nhé.", "Lớp học lúc 20h ạ.", "Con được 8,5 điểm ạ.", "Học phí là 900k ạ.", "Con còn thiếu bài đấy ạ.", "Con được nghỉ nhé."]) {
      expect(unsupported(reply, heard), reply).toBeDefined();
    }
  });
});
