import { createHash } from "node:crypto";
import { z } from "zod";
import { aiIsAway, type AiClient } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { normalizeAnswer } from "../../src/domain/scoring.js";
import { budgetLeft, FEATURE_ID, type Ctx } from "./engine.js";

/**
 * Open questions: the key only has sample answers, so an answer that is none of them is read by a model for meaning and grammar
 * (`open-judge.v1.md`). It says right, wrong or unsure; the score is counted in code, where an unsure one is a doubt (`scoreItems`).
 */
const JUDGE_PROMPT = "open-judge";

/** `tasks`: the instructions printed on its page; with `exercise` and `item` they say what was asked ("write the corrected word"). */
export type OpenAnswer = { samples: readonly string[]; answer: string; exercise?: string; item?: string; tasks?: string };
type OpenVerdict = "right" | "wrong" | "unsure";

const judgeSchema = z.object({ items: z.array(z.object({ id: z.number().int(), verdict: z.enum(["right", "wrong", "unsure"]) })).max(100) });

/** One call for all the answers; one the model leaves out is unsure. */
export async function askJudge(ai: Pick<AiClient, "extract">, list: readonly OpenAnswer[]): Promise<OpenVerdict[]> {
  const pages = [...new Set(list.flatMap((x) => (x.tasks ? [x.tasks] : [])))];
  const items = list.map((x, i) => ({ id: i + 1, ...(x.tasks ? { page: pages.indexOf(x.tasks) + 1, exercise: x.exercise, item: x.item } : {}), samples: x.samples, answer: x.answer }));
  const printed = pages.map((tasks, i) => `\n\nINSTRUCTIONS PRINTED ON PAGE ${i + 1}:\n${tasks}`).join("");
  const out = await ai.extract(judgeSchema, { text: `OPEN ANSWERS:\n${JSON.stringify(items, null, 2)}${printed}` }, { tier: "writer", feature: FEATURE_ID, prompt: JUDGE_PROMPT });
  return list.map((_, i) => out.items.find((x) => x.id === i + 1)?.verdict ?? "unsure");
}

const samplesKey = (samples: readonly string[]): string => createHash("sha256").update(JSON.stringify([...samples].map(normalizeAnswer).sort())).digest("hex");

/** What was said before about this answer; undefined when it was never asked, or was unsure. */
export function judged(ctx: Ctx, x: OpenAnswer): "right" | "wrong" | undefined {
  const r = ctx.db.prepare("SELECT verdict FROM f_grading_judged WHERE samples = ? AND answer = ?").get(samplesKey(x.samples), normalizeAnswer(x.answer)) as { verdict: OpenVerdict } | undefined;
  return r === undefined || r.verdict === "unsure" ? undefined : r.verdict;
}

/** Asks about the answers not asked before and keeps what was said. Those it does not get to are doubts; while the AI is away the marking waits. */
export async function judgeNew(ctx: Ctx, list: readonly OpenAnswer[]): Promise<void> {
  const known = ctx.db.prepare("SELECT 1 FROM f_grading_judged WHERE samples = ? AND answer = ?");
  const fresh = [...new Map(list.map((x) => [`${samplesKey(x.samples)}|${normalizeAnswer(x.answer)}`, x])).values()].filter((x) => known.get(samplesKey(x.samples), normalizeAnswer(x.answer)) === undefined).slice(0, 60);
  if (fresh.length === 0 || !budgetLeft(ctx)) return;
  try {
    const said = await askJudge(ctx.ai, fresh);
    const put = ctx.db.prepare("INSERT OR IGNORE INTO f_grading_judged (samples, answer, verdict, at) VALUES (?, ?, ?, ?)");
    fresh.forEach((x, i) => put.run(samplesKey(x.samples), normalizeAnswer(x.answer), said[i], ctx.clock.now().toISOString()));
  } catch (err) {
    if (aiIsAway(err)) throw err;
    ctx.log.warn({ err: msgOf(err) }, "open answers not judged; they count as doubts");
  }
}
