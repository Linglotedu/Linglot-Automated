import { z } from "zod";
import { aiIsAway } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import type { Box, Graded } from "../../src/domain/scoring.js";
import { PAGE_CALL, zoom, type Page } from "../../src/media/pages.js";
import { FEATURE_ID, labelKey, type Ctx } from "./engine.js";

const CHECK_PROMPT = "answer-check";

const checkSchema = z.object({
  items: z.array(z.object({ exercise: z.string().max(40).optional(), item: z.string().max(20), student: z.string().max(300), right: z.string().max(300), verdict: z.enum(["right", "wrong", "unsure"]) })).max(200),
});
type Checked = z.infer<typeof checkSchema>["items"][number];
/** The usual height of an answer at most: a higher place is a slip of the reader, or an answer that is a whole picture. */
const HIGH = 0.05;
/** The part of the page an exercise's answers are in, with the print around them. `others`: the answers of the page's other exercises, which end it. */
export function around(items: readonly { box?: Box }[], others: readonly { box?: Box }[] = []): Box | undefined {
  const b = items.flatMap((i) => (i.box === undefined ? [] : [i.box]));
  if (b.length === 0) return undefined;
  const next = (r: Box): number => Math.min(...others.flatMap(({ box: o }) => (o !== undefined && o.y > r.y + HIGH && o.x < r.x + r.w && o.x + o.w > r.x ? [o.y - HIGH] : [])), 1);
  const low = (r: Box): number => r.y + (r.h <= HIGH ? r.h : Math.max(HIGH, Math.min(r.h, next(r) - r.y)));
  const [x0, y0, x1, y1] = [Math.min(...b.map((r) => r.x)), Math.min(...b.map((r) => r.y)), Math.max(...b.map((r) => r.x + r.w)), Math.max(...b.map(low))];
  // The sentence stands left and right of the answer, the instructions above; below goes on what was placed a line too high.
  const [x, y] = [Math.max(0, x0 - 0.22), Math.max(0, y0 - 0.07)];
  return { x, y, w: Math.min(1, x1 + 0.22) - x, h: Math.min(1, y1 + 0.07) - y };
}

/**
 * Looks once more at every answer about to be marked wrong by a solution of Vinh's own, in ONE batched vision call per page
 * instead of one call per exercise. When only one exercise is involved it enlarges that exercise; otherwise it sends the page
 * once with any companion pages. A teacher's own key, and what a book prints, is never questioned (`own` picks what is his).
 * What it settles is no doubt any more. Where it sees no clear mistake the answer counts as right, and as wrong where it says nothing; both
 * are doubts.
 */
export async function checkWrong(ctx: Ctx, page: Page, items: readonly Graded[], piece: readonly Page[], own: (i: Graded) => boolean = () => true): Promise<Graded[]> {
  const doubtful = items.filter((i) => i.verdict === "wrong" && i.answer.trim() !== "" && i.by === undefined && own(i));
  if (doubtful.length === 0) return [...items];
  const exercises = [...new Set(doubtful.map((i) => i.exercise))];
  const single = exercises.length === 1 ? exercises[0] : undefined;
  const said = new Map<string, Checked>();
  const list = doubtful
    .map((i) => `- ${single === undefined ? `bài / exercise ${i.exercise} ` : ""}câu / item ${i.item}: đọc được / read “${i.answer}”; tưởng đúng là / thought right “${i.key ?? "?"}”`)
    .join("\n");
  try {
    const part = single === undefined ? undefined : around(items.filter((i) => i.exercise === single), items.filter((i) => i.exercise !== single));
    const lead = part === undefined ? page.path : await zoom(page, part, "check1");
    const extras = piece.filter((p) => p.path !== lead).map((p) => p.path);
    const header = single === undefined
      ? `Soát lại các câu sắp bị chấm sai trên trang này / check the answers about to be marked wrong on this page:\n${list}`
      : `Soát lại các câu sắp bị chấm sai của bài ${single} / check the answers about to be marked wrong in exercise ${single}:\n${list}`;
    const got = await ctx.ai.extract(
      checkSchema,
      { images: [lead, ...extras], system: header },
      { tier: "vision", feature: FEATURE_ID, prompt: CHECK_PROMPT, effort: "low", ...PAGE_CALL },
    );
    for (const g of got.items) {
      const ex = g.exercise ?? single;
      if (ex !== undefined) said.set(labelKey({ exercise: ex, item: g.item }), g);
    }
  } catch (err) {
    if (aiIsAway(err)) throw err;
    ctx.log.warn({ err: msgOf(err) }, "the second look at wrong answers failed");
  }
  const asked = new Set(doubtful.map(labelKey));
  return items.map((i): Graded => {
    if (!asked.has(labelKey(i)) || i.verdict !== "wrong") return i;
    const g = said.get(labelKey(i));
    if (g === undefined) return { ...i, doubt: true };
    const seen: Graded = { ...i, answer: g.student.trim() !== "" ? g.student.trim() : i.answer };
    if (g.verdict === "unsure") return { ...seen, verdict: "right", doubt: true };
    delete seen.doubt;
    if (g.verdict === "right") return { ...seen, verdict: "right", key: seen.answer };
    return { ...seen, ...(g.right.trim() !== "" ? { key: g.right.trim() } : {}) };
  });
}
