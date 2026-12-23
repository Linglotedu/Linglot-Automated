import { z } from "zod";
import { msgOf } from "../../src/common.js";
import type { Box, Graded } from "../../src/domain/scoring.js";
import { zoom, type Page } from "../../src/media/pages.js";
import { FEATURE_ID, isBudgetError, labelKey, type Ctx } from "./engine.js";
import { LONG_CALL, THINK_HARD } from "./solve.js";

const CHECK_PROMPT = "answer-check";

const checkSchema = z.object({
  items: z.array(z.object({ item: z.string().max(20), student: z.string().max(300), right: z.string().max(300), verdict: z.enum(["right", "wrong", "unsure"]) })).max(200),
});
type Checked = z.infer<typeof checkSchema>["items"][number];
/** The part of the page an exercise's answers are in, with the print around them. */
function around(items: readonly Graded[]): Box | undefined {
  const b = items.flatMap((i) => (i.box === undefined ? [] : [i.box]));
  if (b.length === 0) return undefined;
  const [x0, y0, x1, y1] = [Math.min(...b.map((r) => r.x)), Math.min(...b.map((r) => r.y)), Math.max(...b.map((r) => r.x + r.w)), Math.max(...b.map((r) => r.y + Math.min(r.h, 0.05)))];
  // The sentence stands left and right of the answer, the instructions above.
  const [x, y] = [Math.max(0, x0 - 0.22), Math.max(0, y0 - 0.07)];
  return { x, y, w: Math.min(1, x1 + 0.22) - x, h: Math.min(1, y1 + 0.04) - y };
}

const MAX_EXERCISES = 8;

/**
 * Looks once more, closely, at every answer about to be marked wrong by a solution of Vinh's own: each exercise with one in it is shown
 * enlarged by itself. On a whole page he misses which word is underlined, or his solution slips by one item and a row of right answers
 * turns wrong. `piece`: every page of the work, shown whole after it, since the questions may be about a text further up or on another
 * page. A teacher's own key, and what a book prints, is never questioned (`own` picks what is his). What this look does not settle becomes unsure, never wrong on a guess.
 */
export async function checkWrong(ctx: Ctx, page: Page, items: readonly Graded[], piece: readonly Page[], own: (i: Graded) => boolean = () => true): Promise<Graded[]> {
  const doubtful = items.filter((i) => i.verdict === "wrong" && i.answer.trim() !== "" && i.by === undefined && own(i));
  if (doubtful.length === 0) return [...items];
  const exercises = [...new Set(doubtful.map((i) => i.exercise))];
  const said = new Map<string, Checked>();
  await Promise.all(exercises.slice(0, MAX_EXERCISES).map(async (exercise, n) => {
    const own = doubtful.filter((i) => i.exercise === exercise);
    const part = around(items.filter((i) => i.exercise === exercise));
    const list = own.map((i) => `- câu / item ${i.item}: đọc được / read “${i.answer}”; tưởng đúng là / thought right “${i.key ?? "?"}”`).join("\n");
    try {
      const picture = part === undefined ? page.path : await zoom(page, part, `check${n + 1}`);
      const got = await ctx.ai.extract(checkSchema, { images: [picture, ...piece.map((p) => p.path)], system: `Soát lại các câu sắp bị chấm sai của bài ${exercise} / check the answers about to be marked wrong in exercise ${exercise}:\n${list}` }, { tier: "vision", feature: FEATURE_ID, prompt: CHECK_PROMPT, ...LONG_CALL, ...THINK_HARD });
      for (const g of got.items) said.set(labelKey({ exercise, item: g.item }), g);
    } catch (err) {
      if (isBudgetError(err)) throw err;
      ctx.log.warn({ err: msgOf(err) }, "the second look at wrong answers failed");
    }
  }));
  const asked = new Set(doubtful.map(labelKey));
  return items.map((i): Graded => {
    if (!asked.has(labelKey(i)) || i.verdict !== "wrong") return i;
    const g = said.get(labelKey(i));
    if (g === undefined) return { ...i, verdict: "unsure" };
    const answer = g.student.trim() !== "" ? g.student.trim() : i.answer;
    if (g.verdict === "wrong") return { ...i, answer, ...(g.right.trim() !== "" ? { key: g.right.trim() } : {}) };
    return { ...i, answer, verdict: g.verdict, ...(g.verdict === "right" ? { key: answer } : {}) };
  });
}
