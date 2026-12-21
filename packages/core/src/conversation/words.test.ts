import { describe, expect, it } from "vitest";
import { tidy, inventedForStaff, withoutInvented } from "./checks.js";
import { unkeptClaim } from "./notebook.js";
import { asksIfAutomated, hasContent, isSmallTalk, isYesAnswer, looksEnglish } from "./words.js";

const names = ["linglot", "vinh"];

describe("a yes to his own question", () => {
  it.each(["đúng", "Đúng rồi em", "ừ", "ừm", "Ừ gửi đi em", "ok", "oke", "Ok em nhé", "được", "được rồi", "duoc", "làm đi", "lam di em", "gửi đi", "chuẩn", "chuẩn rồi", "yes", "vâng ạ", "Vinh ơi đúng rồi", "ok đúng rồi", "correct", "go ahead", "đúng rôi, em gui đi nào", "em gui đi nhé", "ok gui luon di em", "dc em", "đươc nhé", "gửi đi nào", "chuân rôi", "ừ em gửi ngay đi"])(
    "takes %j as yes", (t) => expect(isYesAnswer(t, names)).toBe(true));
  it.each(["đừng", "dạ đừng ạ", "dung", "dừng", "dùng", "đúng hả?", "đúng chưa", "được không", "ok?", "không", "không phải", "thôi", "ừ nhưng sửa lại 8h", "để cô xem đã", "dung gui", "đừng gui đi", "khoan gửi", "gui cai nao", "nào", "cô ơi", "dạ", "👍", ""])(
    "never takes %j as yes", (t) => expect(isYesAnswer(t, names)).toBe(false));
  it("wants an explicit yes once someone else has spoken in between", () => {
    for (const t of ["đúng", "gửi đi em", "correct"]) expect(isYesAnswer(t, names, true), t).toBe(true);
    for (const t of ["ok", "ừ", "phải rồi em", "chuẩn", "yes"]) expect(isYesAnswer(t, names, true), t).toBe(false);
  });
});

describe("small readings of a message", () => {
  it("knows a sincere question about automation from “who are you”", () => {
    for (const t of ["Vinh ơi em là bot à?", "có phải bot không vậy", "em có phải người thật không", "is this a bot?", "Are you a real person", "đây là tin tự động hả"]) expect(asksIfAutomated(t), t).toBe(true);
    for (const t of ["Bot đã gửi gì hôm nay", "em là ai vậy", "ai đấy", "dừng bot gửi đi", "who are you?"]) expect(asksIfAutomated(t), t).toBe(false);
  });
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

describe("a claim no tool kept", () => {
  const did = (action: string, records = true): { action: string; records: boolean }[] => [{ action, records }];
  it("is found, and is fine once the tool ran", () => {
    for (const t of ["Để em hỏi cô Mai rồi báo cô nhé.", "Em vừa hỏi cô Mai rồi ạ.", "I'll ask the teacher."]) {
      expect(unkeptClaim(t, []), t).toBeDefined();
      expect(unkeptClaim(t, did("notebook.ask")), t).toBeUndefined();
    }
    for (const t of ["Em ghi lại rồi ạ.", "Em đã ghi chú để sửa sau.", "I have noted it."]) {
      expect(unkeptClaim(t, did("control.status", false)), t).toBeDefined();
      expect(unkeptClaim(t, did("notebook.note")), t).toBeUndefined();
    }
    for (const t of ["Dạ em nhớ thêm ý đó rồi cô.", "Em đã lưu lại ý này ạ.", "Em vừa bổ sung rồi cô."]) {
      expect(unkeptClaim(t, []), t).toBeDefined();
      expect(unkeptClaim(t, did("knowledge.remember")), t).toBeUndefined();
    }
    for (const t of ["Em không nhớ ạ.", "Em nhớ là cô dặn 26 buổi.", "Em nhờ cô xem giúp.", "Em lưu ý cô là mai nghỉ."]) expect(unkeptClaim(t, []), t).toBeUndefined();
    for (const t of ["Em nhớ rồi ạ.", "Vâng, em ghi nhớ nhé cô."]) {
      for (const none of [[], did("control.broadcast"), did("notebook.remember", false)]) expect(unkeptClaim(t, none), t).toBeDefined();
      for (const tool of ["note", "adjust", "remember", "learn"]) expect(unkeptClaim(t, did(`notebook.${tool}`)), t).toBeUndefined();
    }
    for (const tool of ["note", "adjust", "remember", "learn"]) expect(unkeptClaim("Em ghi lại rồi.", did(`notebook.${tool}`)), tool).toBeUndefined();
    expect(unkeptClaim("Dạ để em kiểm tra rồi báo lại cô ạ.", [])).toBeDefined();
    expect(unkeptClaim("Em đã báo cô phụ trách rồi ạ.", [])).toBeDefined();
    expect(unkeptClaim("Em đã chuyển câu hỏi cho ban quản lý rồi ạ.", [])).toBeDefined();
  });
  it("is not seen in an ordinary question or answer", () => {
    for (const t of ["Cho em hỏi cô một câu: lớp này học thứ mấy?", "Chấm thử thôi nên em không ghi điểm vào đâu cả.", "Cô ghi giúp em giờ học nhé.", "Em xem rồi, câu 3 sai cô ạ.", "Em sẽ nhờ cô Mai gửi giúp.", "Bài này nhớ làm trước thứ 7 nhé.", "Can I ask you which class?"]) expect(unkeptClaim(t, []), t).toBeUndefined();
  });
});

describe("what code does to a reply", () => {
  it("drops Markdown and the second language, keeping the reader's", () => {
    expect(tidy("**Dạ** em đây cô.", "vi")).toBe("Dạ em đây cô.");
    const both = "Hôm nay em gửi 3 tin rồi cô.\n\nToday I have sent you three messages.";
    expect(tidy(both, "vi")).toBe("Hôm nay em gửi 3 tin rồi cô.");
    expect(tidy(both, "en")).toBe("Today I have sent you three messages.");
  });
  it("finds a class or a score nobody gave him, and nothing else", () => {
    const c = { seen: "lớp B1.7 hôm nay học không. Minh được 8,5 điểm", knownClass: (x: string) => x === "B2.2", photos: false };
    expect(inventedForStaff("Lớp B1.7 học 20h, lớp B2.2 thì nghỉ, Minh 8.5 điểm.", c)).toBeUndefined();
    expect(inventedForStaff("Lớp B1.9 cũng học tối nay.", c)).toBe("lớp B1.9");
    expect(inventedForStaff("An được 9 điểm.", c)).toBe("điểm 9");
    expect(inventedForStaff("Em chấm thử thì được 4/10.", { ...c, photos: true })).toBeUndefined();
    expect(withoutInvented("Lớp B1.7 có học cô ạ. Lớp B1.9 cũng học.", c)).toBe("Lớp B1.7 có học cô ạ.");
  });
});
