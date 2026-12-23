import { describe, expect, it } from "vitest";
import { renderTemplate, type Bi } from "@linglot/core";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { GradedPage } from "../../src/domain/gradings.js";
import type { Graded } from "../../src/domain/scoring.js";
import { commentFactsOf, commentProblem, gvTitleOf, templateComment, writeComment, type CommentDeps, type CommentFacts } from "./comment.js";

/**
 * The comment on graded work (Phase 3 plan, Task 6): written from the grading facts only, checked in code, else the
 * template comment (red pen; praise from 9, the lesson video under 6); a perfect page gets praise only.
 */

const here = dirname(fileURLToPath(import.meta.url));
const tpl = (lang: "vi" | "en", name: string): string => readFileSync(join(here, "..", "..", "templates", "grading", lang, `${name}.md`), "utf8");
const both = (name: string, data: Record<string, unknown>): Bi => ({ vi: renderTemplate(tpl("vi", name), data, "vi"), en: renderTemplate(tpl("en", name), data, "en") });

const g = (exercise: string, item: string, verdict: Graded["verdict"], answer = "x", key = "y"): Graded => ({ exercise, item, answer, verdict, key });
/** Exercise 1 all right but item 3 ("goed", key "went"); exercise 2 item 9 wrong ("b8", key "b9"), item 10 unsure. */
const PAGES: GradedPage[] = [
  {
    page: 24,
    hash: "h",
    path: "p",
    items: [g("1", "1", "right"), g("1", "2", "right"), g("1", "3", "wrong", "goed", "went"), g("2", "8", "right"), g("2", "9", "wrong", "b8", "b9"), g("2", "10", "unsure")],
  },
];
const FACTS = commentFactsOf(PAGES, 6, "teacher", "cô");
const PERFECT = commentFactsOf([{ page: 24, hash: "h", path: "p", items: [g("1", "1", "right"), g("1", "2", "right")] }], 10, "teacher", "cô");

describe("comment: the facts", () => {
  it("carries the score, the wrong items with answer and key, and the exercises; nothing else", () => {
    expect(FACTS).toEqual({
      score: 6,
      perfect: false,
      wrong: [
        { exercise: "1", item: "3", answer: "goed", key: "went" },
        { exercise: "2", item: "9", answer: "b8", key: "b9" },
      ],
      exercises: ["1", "2"],
      voice: "teacher",
      title: "cô",
    });
    expect(PERFECT.perfect).toBe(true);
    expect(commentFactsOf(PAGES.map((p) => ({ ...p, items: p.items.filter((i) => i.verdict !== "wrong") })), 10, "teacher", "cô").perfect).toBe(false); // still unsure
  });

  it("takes the GV's own title, else cô", () => {
    expect(gvTitleOf({ titles: { "gv-thay-nam": "thầy" } }, "gv-thay-nam")).toBe("thầy");
    expect(gvTitleOf({ titles: {} }, "gv-co-lan")).toBe("cô");
    expect(gvTitleOf(undefined, undefined)).toBe("cô");
  });
});

describe("comment: the check", () => {
  it("accepts a comment naming wrong items, their answers and keys, and the score", () => {
    expect(commentProblem("Bài 1 câu 3 em viết “goed”, đáp án là “went”. Em ôn lại động từ bất quy tắc nhé.", FACTS)).toBeUndefined();
    expect(commentProblem("Em được 6 điểm; câu 3 và 9 em xem lại nhé!", FACTS)).toBeUndefined();
    expect(commentProblem('In exercise 2, item 9 the answer is "b9", not "b8". Look again at the irregular verbs.', FACTS)).toBeUndefined();
    expect(commentProblem("Cô thấy em làm bài cẩn thận, chỉ cần xem lại bài 2 câu 9 nhé.", FACTS)).toBeUndefined();
  });

  it("refuses an item that is not wrong, alone or with its exercise", () => {
    expect(commentProblem("Em xem lại câu 2 nhé.", FACTS)).toMatch(/item 2/u);
    expect(commentProblem("Em xem lại bài 2 câu 8 nhé.", FACTS)).toMatch(/item 2\/8/u);
    expect(commentProblem("Em xem lại bài 1 câu 9 nhé.", FACTS)).toMatch(/item 1\/9/u); // 9 is wrong in exercise 2, not 1
    expect(commentProblem("Look again at items 3 and 4.", FACTS)).toMatch(/item 4/u);
    expect(commentProblem("Em xem lại bài 5 nhé.", FACTS)).toMatch(/exercise 5/u);
  });

  it("refuses what stands for a name taken out of the staff's rules", () => {
    expect(commentProblem("Em xem lại bài 2 câu 9 nhé, như [tên] vậy.", FACTS)).toMatch(/blank/u);
  });

  it("refuses a number or a quoted word the facts do not hold", () => {
    expect(commentProblem("Em được 7 điểm rồi.", FACTS)).toMatch(/number 7/u);
    expect(commentProblem("Em viết “gone” chưa đúng nhé.", FACTS)).toMatch(/quoted/u);
    expect(commentProblem("Remember: 'has gone' is the past participle.", FACTS)).toMatch(/quoted/u);
    expect(commentProblem("Don't forget the irregular verbs, it's easy.", FACTS)).toBeUndefined(); // apostrophes are not quotes
  });

  it("lets it say what to learn again, the video and the red pen, in a few sentences", () => {
    expect(commentProblem("Em cần ôn lại thì Quá khứ đơn nhé. Em xem lại video bài học để nắm chắc phần này. Em lấy bút đỏ sửa lại lỗi sai vào bài đã làm nhé, để nhớ và rút kinh nghiệm.", FACTS)).toBeUndefined();
  });

  it("refuses praise of ability, a comparison, or too many sentences", () => {
    expect(commentProblem("Em giỏi lắm.", PERFECT)).toMatch(/student/u);
    expect(commentProblem("Em làm tốt hơn các bạn khác.", PERFECT)).toMatch(/student/u);
    expect(commentProblem("You are so smart!", PERFECT)).toMatch(/student/u);
    expect(commentProblem("Tốt. ".repeat(7), PERFECT)).toMatch(/7 sentences/u);
    expect(commentProblem(`Em ${"xem lại ".repeat(80)}nhé.`, FACTS)).toBe("too long");
  });

  it("refuses any item on a perfect page (praise only)", () => {
    expect(commentProblem("Em làm đúng hết cả bài rồi, cô khen em nhé!", PERFECT)).toBeUndefined();
    expect(commentProblem("Em làm đúng hết, nhớ xem lại câu 2 nhé.", PERFECT)).toMatch(/praise only/u);
  });

  it("refuses advice, an exercise or a number other than the score on a perfect page", () => {
    expect(commentProblem("Điểm: 10. Well done, every answer is right!", PERFECT)).toBeUndefined();
    expect(commentProblem("Great work! Remember to check your spelling next time.", PERFECT)).toMatch(/praise only/u);
    expect(commentProblem("Em làm đúng hết rồi, lần sau em nhớ xem lại chính tả nhé.", PERFECT)).toMatch(/praise only/u);
    expect(commentProblem("Em làm tốt lắm, nhớ kiểm tra lại bài nhé.", PERFECT)).toMatch(/praise only/u);
    expect(commentProblem("Bài 1 em làm đúng hết rồi!", PERFECT)).toMatch(/praise only/u);
    expect(commentProblem("Em làm đúng 2 câu rồi!", PERFECT)).toMatch(/praise only/u);
  });

  it("uses the perfect template when the writer gives advice on a perfect page", async () => {
    const d = deps({ vi: "Em làm tốt lắm, lần sau nhớ kiểm tra chính tả nhé.", en: "Great work! Remember to check your spelling next time." });
    expect(await writeComment(d, PERFECT)).toEqual({ vi: "Điểm: 10. Em làm đúng hết cả bài rồi, cô khen em nhé!", en: "Score: 10. Every answer is right, and your teacher says well done!" });
  });
});

/** A writer that returns `out` (or fails), counting its calls. */
function deps(out: Bi | Error, o: { budget?: boolean } = {}): CommentDeps & { calls: number; warned: string[] } {
  const d = {
    calls: 0,
    warned: [] as string[],
    ai: {
      extract: <T,>(): Promise<T> => {
        d.calls++;
        return out instanceof Error ? Promise.reject(out) : Promise.resolve(out as T);
      },
    },
    budgetLeft: () => o.budget ?? true,
    both,
    feature: "grading",
    log: { warn: (x: Record<string, unknown>) => void d.warned.push(String(x.why ?? x.err)) },
  };
  return d;
}

describe("comment: writing it", () => {
  const RED = { vi: "Em lấy bút đỏ sửa lại lỗi sai vào bài đã làm nhé, để nhớ và rút kinh nghiệm.", en: "Please correct your mistakes in red pen on the page you did, so that you remember them." };
  const PLAIN = { vi: `Điểm: 6. ${RED.vi}`, en: `Score: 6. ${RED.en}` };

  it("without the writer: under 6 points also the lesson video; the score is not said twice when it stands above", () => {
    expect(templateComment(both, { ...FACTS, score: 5 }).vi).toBe(`Điểm: 5. Em xem lại video bài học để nắm chắc phần này nhé. ${RED.vi}`);
    expect(templateComment(both, { ...FACTS, listed: true }).vi).toBe(RED.vi);
  });


  it("uses the writer's comment when it holds to the facts", async () => {
    const c = { vi: "Bài 1 câu 3 em viết “goed”, đáp án là “went”. Em ôn lại động từ bất quy tắc nhé.", en: 'In exercise 1, item 3 the answer is "went", not "goed". Look again at the irregular verbs.' };
    const d = deps(c);
    expect(await writeComment(d, FACTS)).toEqual(c);
    expect(d.calls).toBe(1);
  });

  it("falls back to the template when the reply names an item that is not wrong", async () => {
    const d = deps({ vi: "Em xem lại câu 2 nhé.", en: "Look again at item 2." });
    expect(await writeComment(d, FACTS)).toEqual(PLAIN);
    expect(d.warned).toEqual(["item 2 is not wrong"]);
  });

  it("falls back to the template when only the English names something else", async () => {
    expect(await writeComment(deps({ vi: "Em xem lại câu 3 nhé.", en: "Look again at item 5." }), FACTS)).toEqual(PLAIN);
  });

  it("uses the template with no call when the budget is used up, when nothing is graded, and when the writer fails", async () => {
    const poor = deps({ vi: "x", en: "x" }, { budget: false });
    expect(await writeComment(poor, FACTS)).toEqual(PLAIN);
    expect(poor.calls).toBe(0);
    const none = deps({ vi: "x", en: "x" });
    const ungraded: CommentFacts = { ...FACTS, wrong: [] };
    delete ungraded.score;
    expect(await writeComment(none, ungraded)).toEqual({ vi: "Em xem lại các câu cô đánh dấu nhé.", en: "Please look again at the items your teacher marked." });
    expect(none.calls).toBe(0);
    expect(await writeComment(deps(new Error("down")), FACTS)).toEqual(PLAIN);
  });

  it("praises a perfect page from the template, in the GV's own title", () => {
    const f = commentFactsOf([{ page: 24, hash: "h", path: "p", items: [g("1", "1", "right")] }], 10, "teacher", "thầy");
    expect(templateComment(both, f)).toEqual({ vi: "Điểm: 10. Em làm đúng hết cả bài rồi, thầy khen em nhé!", en: "Score: 10. Every answer is right, and your teacher says well done!" });
    expect(templateComment(both, { ...FACTS, score: 8.5 }).vi).toBe("Điểm: 8,5. Em lấy bút đỏ sửa lại lỗi sai vào bài đã làm nhé, để nhớ và rút kinh nghiệm.");
  });
});
