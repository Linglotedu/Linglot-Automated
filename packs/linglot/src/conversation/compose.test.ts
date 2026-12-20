import { describe, expect, it } from "vitest";
import { PERSONA_DEFAULTS, type Bi } from "@linglot/core";
import { FakeAi } from "@linglot/testkit";
import { Composer, ungrounded } from "./compose.js";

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

function composerWith(out: unknown): { c: Composer; ai: FakeAi } {
  const ai = new FakeAi();
  if (out instanceof Error) ai.failWith(out);
  else ai.reply(() => true, out);
  return { c: new Composer({ ai, persona: () => PERSONA_DEFAULTS }), ai };
}

const input = { facts, audience: "parent" as const, template, feature: "family-qa", question: "Con em tuần này còn thiếu bài gì không ạ?" };

describe("the grounded composer", () => {
  it("uses the writer's reply when every fact in it is in the facts", async () => {
    const reply = {
      vi: "Dạ tuần này Hiền đã nộp Workbook rồi, chỉ còn K12 hạn thứ 5 (24/12) thôi ạ.",
      en: "This week Hiền has handed in the Workbook; only K12 is left, due Thursday 24/12.",
    };
    const { c, ai } = composerWith(reply);
    expect(await c.compose(input)).toEqual(reply);
    expect(ai.calls.map((x) => [x.method, x.tier])).toEqual([["extract", "writer"]]);
    // The facts are sent as JSON, the tone for a parent rides in the system text.
    expect(ai.calls[0]?.input.text).toContain('"student": "Hiền"');
    expect(ai.calls[0]?.input.system).toContain("Audience: a parent");
  });

  it("falls back to the template when the reply invents a date", async () => {
    const { c } = composerWith({ vi: "Dạ Hiền còn thiếu K12, hạn 25/12 ạ.", en: "Hiền still has to hand in K12, due 25/12." });
    expect(await c.compose(input)).toEqual(template);
  });

  it("falls back to the template when the reply invents a name, a number, a weekday or a time", async () => {
    for (const vi of [
      "Dạ Hiền và Minh còn thiếu K12 ạ.",
      "Dạ Hiền còn thiếu 2 bài ạ.",
      "Dạ Hiền còn thiếu K12, hạn thứ 6 ạ.",
      "Dạ Hiền còn thiếu K12, hạn 23:59 thứ 5 ạ.",
      "Dạ lớp B2.3 còn thiếu K12 ạ.",
    ]) {
      const { c } = composerWith({ vi, en: "Hiền still has to hand in K12." });
      expect(await c.compose(input), vi).toEqual(template);
    }
  });

  it("checks the English reply too", async () => {
    const { c } = composerWith({ vi: "Dạ Hiền còn thiếu K12 ạ.", en: "Hiền still has to hand in K12 by Friday." });
    expect(await c.compose(input)).toEqual(template);
  });

  it("falls back to the template when the writer is off, over budget or fails", async () => {
    const { c } = composerWith(new Error("AI budget for the day is used up"));
    expect(await c.compose(input)).toEqual(template);
  });

  it("never takes a fact from the question", () => {
    expect(ungrounded("Dạ An còn thiếu K12 ạ.", facts, template, PERSONA_DEFAULTS)).toBe("name an");
    expect(ungrounded("Dạ Hiền còn thiếu K12 (thứ năm, 24/12) ạ.", facts, template, PERSONA_DEFAULTS)).toBeUndefined();
    expect(ungrounded("Em là Vinh ạ.", facts, template, PERSONA_DEFAULTS)).toBeUndefined();
    // A given name that is also a word ("An", "Mai") is still a name at the start of a sentence.
    expect(ungrounded("An còn thiếu K12 ạ.", facts, template, PERSONA_DEFAULTS)).toBe("name an");
    expect(ungrounded("Mai Hiền nộp K12 nhé.", facts, template, PERSONA_DEFAULTS)).toBe("name mai");
  });

  it("falls back to the template when the reply gives a piece of work a status the facts do not", async () => {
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
      const { c } = composerWith(reply);
      expect(await c.compose(input), reply.vi).toEqual(template);
    }
    expect(ungrounded("Dạ, K12 của con đã nộp rồi ạ, hạn thứ 5, 24/12.", facts, template, PERSONA_DEFAULTS)).toBe("status handed");
    expect(ungrounded("Hiền has not handed in K12 yet.", facts, template, PERSONA_DEFAULTS)).toBeUndefined();
    expect(ungrounded("Dạ Hiền đã nộp Workbook, còn thiếu K12 ạ.", facts, template, PERSONA_DEFAULTS)).toBeUndefined();
  });

  it("falls back to the template when the reply promises or allows something, even all in lower case", async () => {
    for (const vi of ["dạ cô sẽ cho con nộp muộn ạ", "Dạ cô cho phép Hiền nộp K12 sau ạ.", "Dạ em hứa sẽ nhắc cô ạ.", "Dạ K12 nộp muộn cũng được ạ."]) {
      const { c } = composerWith({ vi, en: "Hiền still has to hand in K12." });
      expect(await c.compose(input), vi).toEqual(template);
    }
    for (const en of ["The teacher will allow a late K12.", "Hiền can hand in K12 later.", "No problem, K12 can wait."]) {
      const { c } = composerWith({ vi: "Dạ Hiền còn thiếu K12 ạ.", en });
      expect(await c.compose(input), en).toEqual(template);
    }
    // A promise word hidden inside a longer word of the facts ("hua" in "chua") is still a promise.
    const chua: Bi = { vi: "Dạ Hiền chưa nộp K12 ạ.", en: "Hiền has not handed in K12 yet." };
    expect(ungrounded("Dạ em hứa sẽ nhắc Hiền ạ.", facts, chua, PERSONA_DEFAULTS)).toMatch(/^promise/u);
    // A handed-in claim with words between the verb and "rồi" is still read.
    expect(ungrounded("Dạ Hiền nộp K12 cho cô rồi ạ.", facts, template, PERSONA_DEFAULTS)).toBe("status handed");
    // An extension the facts hold may be told.
    const extended = { ...facts, assignments: [{ kind: "K12", status: "missing", due: "thứ 5, 24/12", extended: true }] };
    const t: Bi = { vi: "Dạ Hiền còn thiếu K12 (được gia hạn đến thứ 5, 24/12) ạ.", en: "Hiền still has to hand in K12 (extended to Thursday 24/12)." };
    expect(ungrounded("Dạ K12 của Hiền được gia hạn đến thứ 5, 24/12 ạ.", extended, t, PERSONA_DEFAULTS)).toBeUndefined();
  });

  it("accepts a link only when the facts hold it exactly", () => {
    const f = { link: "https://example.test/sach-b2" };
    const t: Bi = { vi: "Dạ file sách ở đây ạ.", en: "The book files are here." };
    expect(ungrounded("Dạ file sách ở https://example.test/sach-b2 ạ.", f, t, PERSONA_DEFAULTS)).toBeUndefined();
    expect(ungrounded("Dạ file sách ở https://example.test/sach-b1 ạ.", f, t, PERSONA_DEFAULTS)).toMatch(/^link/);
  });
});
