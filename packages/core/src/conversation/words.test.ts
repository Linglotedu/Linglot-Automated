import { describe, expect, it } from "vitest";
import { thinksAloud, tidy } from "./checks.js";
import { hasContent, isSmallTalk, isYesAnswer, looksEnglish } from "./words.js";

const names = ["linglot", "vinh"];

describe("a yes to his own question", () => {
  it.each(["đúng", "Đúng rồi em", "đồng ý", "đòng ý", "dong y em", "ừ", "ừm", "Ừ gửi đi em", "ok", "oke", "Ok em nhé", "được", "được rồi", "duoc", "làm đi", "lam di em", "gửi đi", "chuẩn", "chuẩn rồi", "yes", "vâng ạ", "Vinh ơi đúng rồi", "ok đúng rồi", "correct", "go ahead"])(
    "takes %j as yes", (t) => expect(isYesAnswer(t, names)).toBe(true));
  it.each(["đừng", "dạ đừng ạ", "dung", "dừng", "dùng", "đúng hả?", "đúng chưa", "được không", "ok?", "không", "không phải", "thôi", "ừ nhưng sửa lại 8h", "để cô xem đã", "cô ơi", "dạ", "👍", ""])(
    "never takes %j as yes", (t) => expect(isYesAnswer(t, names)).toBe(false));
  it("wants an explicit yes once someone else has spoken in between", () => {
    for (const t of ["đúng", "gửi đi em", "correct"]) expect(isYesAnswer(t, names, true), t).toBe(true);
    for (const t of ["ok", "ừ", "phải rồi em", "chuẩn", "yes"]) expect(isYesAnswer(t, names, true), t).toBe(false);
  });
});

describe("small readings of a message", () => {
  it("reads English, also next to unaccented Vietnamese", () => {
    for (const t of ["thanks, how are you doing?", "So you only reply to staff?", "Introduce yourself, Vinh"]) expect(looksEnglish(t), t).toBe(true);
    for (const t of ["cảm ơn em", "cam on em", "lop B1.7 hom nay co hoc khong", "vinh oi hom nay gui may tin roi", "ok em", "Hi Vinh", "hello", "ok thanks em", "@Linglot dừng gửi", "gửi tiếp đi"]) expect(looksEnglish(t), t).toBe(false);
  });
  it("knows what says nothing", () => {
    for (const t of ["dạ", "ok", "cô ơi", "Vinh", "👍"]) expect(hasContent(t, names), t).toBe(false);
    expect(hasContent("lớp kia cơ", names)).toBe(true);
    expect(isSmallTalk("cảm ơn Vinh nhé")).toBe(true);
    expect(isSmallTalk("cảm ơn, gửi lại tin hôm qua giúp")).toBe(false);
  });
});

describe("what code does to a reply", () => {
  it("tells his own thinking from a message to somebody who reads Vietnamese", () => {
    for (const t of [
      "timetable. So they want to know the day of the lesson? Then I should look into the class first.",
      "The user wants the timetable. I should open the class first and then answer them. Dạ lớp học thứ 3 ạ.",
    ]) expect(thinksAloud(t), t).toBe(true);
    for (const t of [
      "Dạ lớp B1.1 học thứ 3 ạ.", "Dạ em gửi ạ: The students have been learning here since last year and they like it a lot.",
      "Workbook Unit 5, Reading Part 3, Speaking Part 2: các bạn làm xong rồi ạ.", "https://zoom.us/j/123 là link tối nay ạ", "ok", "",
    ]) expect(thinksAloud(t), t).toBe(false);
  });
  it("drops Markdown and the second language, keeping the reader's", () => {
    expect(tidy("**Dạ** em đây cô.", "vi")).toBe("Dạ em đây cô.");
    const both = "Hôm nay em gửi 3 tin rồi cô.\n\nToday I have sent you three messages.";
    expect(tidy(both, "vi")).toBe("Hôm nay em gửi 3 tin rồi cô.");
    expect(tidy(both, "en")).toBe("Today I have sent you three messages.");
  });
});
