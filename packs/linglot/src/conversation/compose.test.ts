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

  it("accepts a link only when the facts hold it exactly", () => {
    const f = { link: "https://example.test/sach-b2" };
    const t: Bi = { vi: "Dạ file sách ở đây ạ.", en: "The book files are here." };
    expect(ungrounded("Dạ file sách ở https://example.test/sach-b2 ạ.", f, t, PERSONA_DEFAULTS)).toBeUndefined();
    expect(ungrounded("Dạ file sách ở https://example.test/sach-b1 ạ.", f, t, PERSONA_DEFAULTS)).toMatch(/^link/);
  });
});
