import { describe, expect, it } from "vitest";
import { inOne } from "./one-line.js";

const both = (vi: string, en = vi): { vi: string; en: string } => ({ vi, en });
const vi = (list: string[]): string[] => inOne(list.map((x) => both(x))).map((x) => x.vi);

describe("sentences that say the same of several", () => {
  it("become one, in the order they came; the others stay", () => {
    expect(vi(["chuyển bài đã chấm cho Lê An lớp B1.9", "gửi link phòng học", "chuyển bài đã chấm cho Trần Minh lớp B1.9", "chuyển bài đã chấm cho Vũ Hà My lớp B1.9"])).toEqual([
      "chuyển bài đã chấm cho Lê An, Trần Minh và Vũ Hà My lớp B1.9", "gửi link phòng học",
    ]);
    expect(vi(["Em gửi bài Workbook của An (8 điểm) vào nhóm “An” nhé?", "Em gửi bài Workbook của Minh (9 điểm) vào nhóm “Minh” nhé?"])).toEqual([
      "Em gửi bài Workbook của An (8 điểm) vào nhóm “An” và Minh (9 điểm) vào nhóm “Minh” nhé?",
    ]);
    // A name in quotation marks stays whole, also where the names begin or end alike.
    expect(vi(["Dạ em gửi bài chấm vào nhóm “B2.2. An” rồi ạ.", "Dạ em gửi bài chấm vào nhóm “B2.2. Minh” rồi ạ."])).toEqual(["Dạ em gửi bài chấm vào nhóm “B2.2. An” và “B2.2. Minh” rồi ạ."]);
    expect(vi(["em ghi bài của nhóm An (lớp B1.9) rồi", "em ghi bài của nhóm Minh (lớp B1.9) rồi"])).toEqual(["em ghi bài của nhóm An và Minh (lớp B1.9) rồi"]);
  });

  it("stay apart where they have little in common, are the whole of one another, or have lines of their own; the same twice is said once", () => {
    for (const list of [["Dạ em ghi rồi ạ.", "Dạ em gửi rồi ạ."], ["gửi bài cho An lớp B1.9", "gửi bài"], ["em ghi bài của An\nrồi ạ nhé cô", "em ghi bài của Minh\nrồi ạ nhé cô"]]) expect(vi(list)).toEqual(list);
    expect(vi(["em ghi bài của An rồi ạ", "em ghi bài của An rồi ạ"])).toEqual(["em ghi bài của An rồi ạ"]);
    expect(inOne([])).toEqual([]);
  });

  it("each language joins in its own words", () => {
    expect(inOne([both("nhắc bài của An lớp B1.9", "remind An of the work in B1.9"), both("nhắc bài của Minh lớp B1.9", "remind Minh of the work in B1.9")])).toEqual([
      both("nhắc bài của An và Minh lớp B1.9", "remind An and Minh of the work in B1.9"),
    ]);
  });
});
