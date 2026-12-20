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
const check = (reply: string): string | undefined => ungrounded(reply, facts, said, "Vinh");

describe("a reply made from a tool's facts", () => {
  it("accepts a reply whose every fact is in the facts, in either language", () => {
    expect(check("Dạ tuần này Hiền đã nộp Workbook rồi, chỉ còn K12 hạn thứ 5 (24/12) thôi ạ.")).toBeUndefined();
    expect(check("This week Hiền has handed in the Workbook; only K12 is left, due Thursday 24/12.")).toBeUndefined();
  });

  it("refuses an invented date, name, number, weekday, time or class", () => {
    for (const reply of [
      "Dạ Hiền còn thiếu K12, hạn 25/12 ạ.", "Dạ Hiền và Minh còn thiếu K12 ạ.", "Dạ Hiền còn thiếu 2 bài ạ.", "Dạ Hiền còn thiếu K12, hạn thứ 6 ạ.",
      "Dạ Hiền còn thiếu K12, hạn 23:59 thứ 5 ạ.", "Dạ lớp B2.3 còn thiếu K12 ạ.", "Hiền still has to hand in K12 by Friday.",
    ]) expect(check(reply), reply).toBeDefined();
  });

  it("never takes a fact from the question", () => {
    expect(ungrounded("Dạ An còn thiếu K12 ạ.", facts, said, "Vinh")).toBe("name an");
    expect(ungrounded("Dạ Hiền còn thiếu K12 (thứ năm, 24/12) ạ.", facts, said, "Vinh")).toBeUndefined();
    expect(ungrounded("Em là Vinh ạ.", facts, said, "Vinh")).toBeUndefined();
    // A given name that is also a word ("An", "Mai") is still a name at the start of a sentence.
    expect(ungrounded("An còn thiếu K12 ạ.", facts, said, "Vinh")).toBe("name an");
    expect(ungrounded("Mai Hiền nộp K12 nhé.", facts, said, "Vinh")).toBe("name mai");
  });

  it("refuses a reply that gives a piece of work a status the facts do not", () => {
    // Every token is in the facts, but K12 is missing, not handed in.
    for (const reply of [
      { vi: "Dạ, K12 của con đã nộp rồi ạ, hạn thứ 5, 24/12.", en: "K12 has been handed in, due Thursday 24/12." },
      { vi: "Dạ Hiền nộp xong K12 rồi ạ.", en: "Hiền has handed in K12." },
      { vi: "Dạ Workbook, K12 đã nộp đủ ạ.", en: "Workbook and K12 are handed in." },
      { vi: "Dạ Hiền đã nộp hết bài rồi ạ.", en: "Hiền has handed in everything." },
      { vi: "Dạ Workbook còn thiếu ạ.", en: "The Workbook is missing." },
      { vi: "Dạ Hiền nộp Workbook muộn ạ.", en: "Hiền handed in the Workbook late." },
      { vi: "Dạ K12 của Hiền được gia hạn ạ.", en: "K12 was extended." },
    ]) {
      expect(check(reply.vi), reply.vi).toBeDefined();
      expect(check(reply.en), reply.en).toBeDefined();
    }
    expect(ungrounded("Dạ, K12 của con đã nộp rồi ạ, hạn thứ 5, 24/12.", facts, said, "Vinh")).toBe("status handed");
    expect(ungrounded("Hiền has not handed in K12 yet.", facts, said, "Vinh")).toBeUndefined();
    expect(ungrounded("Dạ Hiền đã nộp Workbook, còn thiếu K12 ạ.", facts, said, "Vinh")).toBeUndefined();
  });

  it("refuses a reply that promises or allows something, even all in lower case", () => {
    for (const vi of ["dạ cô sẽ cho con nộp muộn ạ", "Dạ cô cho phép Hiền nộp K12 sau ạ.", "Dạ em hứa sẽ nhắc cô ạ.", "Dạ K12 nộp muộn cũng được ạ."]) {
      expect(check(vi), vi).toBeDefined();
    }
    for (const en of ["The teacher will allow a late K12.", "Hiền can hand in K12 later.", "No problem, K12 can wait."]) {
      expect(check(en), en).toBeDefined();
    }
    // A promise word hidden inside a longer word of the facts ("hua" in "chua") is still a promise.
    const chua: Bi = { vi: "Dạ Hiền chưa nộp K12 ạ.", en: "Hiền has not handed in K12 yet." };
    expect(ungrounded("Dạ em hứa sẽ nhắc Hiền ạ.", facts, chua.vi, "Vinh")).toMatch(/^promise/u);
    // A handed-in claim with words between the verb and "rồi" is still read.
    expect(ungrounded("Dạ Hiền nộp K12 cho cô rồi ạ.", facts, said, "Vinh")).toBe("status handed");
    // An extension the facts hold may be told.
    const extended = { ...facts, assignments: [{ kind: "K12", status: "missing", due: "thứ 5, 24/12", extended: true }] };
    const t: Bi = { vi: "Dạ Hiền còn thiếu K12 (được gia hạn đến thứ 5, 24/12) ạ.", en: "Hiền still has to hand in K12 (extended to Thursday 24/12)." };
    expect(ungrounded("Dạ K12 của Hiền được gia hạn đến thứ 5, 24/12 ạ.", extended, t.vi, "Vinh")).toBeUndefined();
  });

  it("accepts a link only when the facts hold it exactly", () => {
    const f = { link: "https://example.test/sach-b2" };
    const t: Bi = { vi: "Dạ file sách ở đây ạ.", en: "The book files are here." };
    expect(ungrounded("Dạ file sách ở https://example.test/sach-b2 ạ.", f, t.vi, "Vinh")).toBeUndefined();
    expect(ungrounded("Dạ file sách ở https://example.test/sach-b1 ạ.", f, t.vi, "Vinh")).toMatch(/^link/);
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
