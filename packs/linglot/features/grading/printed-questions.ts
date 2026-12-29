import { z } from "zod";
import { aiIsAway } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { labelKey, type AnswerKey } from "../../src/domain/scoring.js";
import { PAGE_CALL } from "../../src/media/pages.js";
import { budgetLeft, FEATURE_ID, type Ctx } from "./engine.js";

const QUESTIONS_PROMPT = "page-questions";

const questionsSchema = z.object({ items: z.array(z.object({ exercise: z.string().max(40), item: z.string().max(20), instruction: z.string().max(300).nullish(), question: z.string().max(600) })).max(200) });

/** What a book page asks, by `labelKey`. */
export type PrintedQuestions = ReadonlyMap<string, { instruction?: string; question: string }>;

/** The questions of this page as they were read from the book; empty while they were not. */
export function printedQuestions(ctx: Ctx, bookId: string, page: number): PrintedQuestions {
  const r = ctx.db.prepare("SELECT items_json FROM f_grading_printed WHERE book_id = ? AND page = ?").get(bookId, page) as { items_json: string } | undefined;
  const items = r === undefined ? [] : (JSON.parse(r.items_json) as z.infer<typeof questionsSchema>["items"]);
  return new Map(items.map((i) => [labelKey(i), { ...(i.instruction ? { instruction: i.instruction } : {}), question: i.question }]));
}

/**
 * Reads what a workbook page asks from the centre's own clean copy of it, once and for good: whoever judges an answer has to see the question.
 * Without that copy, or when it cannot be read, the answers are judged by the key alone.
 */
export async function readQuestions(ctx: Ctx, bookId: string, key: Pick<AnswerKey, "page" | "items">): Promise<void> {
  if (ctx.db.prepare("SELECT 1 FROM f_grading_printed WHERE book_id = ? AND page = ?").get(bookId, key.page) !== undefined || !budgetLeft(ctx)) return;
  const path = ctx.pack.library.workbookPages(bookId).find((p) => p.page === key.page)?.path;
  if (path === undefined) return;
  const labels = [...new Set(key.items.map((i) => i.exercise))].map((ex) => `bài / exercise ${ex}: câu / items ${key.items.filter((i) => i.exercise === ex).map((i) => i.item).join(", ")}`).join("\n");
  try {
    const got = await ctx.ai.extract(questionsSchema, { images: [path], system: labels }, { tier: "vision", feature: FEATURE_ID, prompt: QUESTIONS_PROMPT, effort: "low", ...PAGE_CALL });
    ctx.db.prepare("INSERT OR IGNORE INTO f_grading_printed (book_id, page, items_json, at) VALUES (?, ?, ?, ?)").run(bookId, key.page, JSON.stringify(got.items), ctx.clock.now().toISOString());
  } catch (err) {
    if (aiIsAway(err)) throw err;
    ctx.log.warn({ err: msgOf(err), page: key.page }, "the questions of a book page not read; its answers are judged by the key");
  }
}
