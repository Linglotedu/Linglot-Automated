import { createHash } from "node:crypto";
import { z } from "zod";
import { aiIsAway, type AiClient } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { normalizeAnswer, type Judged, type KeyItem } from "../../src/domain/scoring.js";
import { budgetLeft, FEATURE_ID, labelKey, type Ctx } from "./engine.js";

/**
 * An answer that is not, word for word, what the key says is read by a model beside the printed question (`fair-judge.v1.md`): right, right
 * but for the spelling of a word the exercise is not about, or wrong. Compared with the key alone, one in six wrong marks was unfair
 * (29/12): two orders of the same words, only the corrected part of a sentence, a slip in a word that was only copied. The score is
 * counted in code (`scoreItems`), and what was said once is kept, so that the same answer gets the same mark in the whole class.
 */
const JUDGE_PROMPT = "fair-judge";
/** So many answers go into one call, and so many are asked about in one piece of work at most. */
const IN_ONE = 15;
const AT_MOST = 90;

/** `key`: the samples of an open question, or with `only` the one right answer. `question`: as it is printed, when the book's page is kept. */
export type Asked = { exercise: string; item: string; key: readonly string[]; only: boolean; answer: string; instruction?: string; question?: string; /** Which book page it is on. */ about?: string };
type Said = Judged | "unsure";

const judgeSchema = z.object({
  items: z.array(z.object({ id: z.number().int(), sentence: z.string().max(600), verdict: z.enum(["right", "slip", "wrong", "unsure"]), fix: z.string().max(60).nullish() })).max(IN_ONE * 2),
});

/** What `k` asks about this answer. The same words again and again, so that what was said of it is found. */
export const askedOf = (k: Pick<KeyItem, "exercise" | "item" | "answers" | "open">, answer: string, at: Pick<Asked, "instruction" | "question" | "about">): Asked =>
  ({ exercise: k.exercise, item: k.item, key: k.answers, only: k.open !== true, answer, ...at });

function saidOf(x: Asked, r: z.infer<typeof judgeSchema>["items"][number] | undefined): Said {
  if (r === undefined || r.verdict === "unsure") return "unsure";
  if (r.verdict === "wrong") return { verdict: "wrong" };
  const fix = r.verdict === "slip" ? (r.fix ?? "").normalize("NFC").trim() : "";
  // One word, and not one they wrote: else there is nothing to put right.
  const written = normalizeAnswer(x.answer).split(/[^\p{L}\p{N}'-]+/u);
  return { verdict: "right", ...(/^[\p{L}\p{N}'’-]{1,40}$/u.test(fix) && !written.includes(normalizeAnswer(fix)) ? { fix } : {}) };
}

/** What the judge says of each; one the model leaves out is unsure. */
export async function askJudge(ai: Pick<AiClient, "extract">, list: readonly Asked[]): Promise<Said[]> {
  const parts = Array.from({ length: Math.ceil(list.length / IN_ONE) }, (_, i) => list.slice(i * IN_ONE, (i + 1) * IN_ONE));
  const said = await Promise.all(parts.map(async (part) => {
    const items = part.map((x, i) => ({ id: i + 1, instruction: x.instruction ?? null, question: x.question ?? null, key: x.key, only: x.only, answer: x.answer }));
    const out = await ai.extract(judgeSchema, { text: `ANSWERS:\n${JSON.stringify(items, null, 1)}` }, { tier: "writer", feature: FEATURE_ID, prompt: JUDGE_PROMPT, effort: "low", maxTokens: 3000 });
    return part.map((x, i) => saidOf(x, out.items.find((r) => r.id === i + 1)));
  }));
  return said.flat();
}

/** The question with its key: a key that was fixed, or a printed question that is known only now, is asked about anew. */
const questionKey = (x: Asked): string =>
  createHash("sha256").update(JSON.stringify([x.about ?? "", labelKey(x), x.only, x.key.map(normalizeAnswer).sort(), x.question ?? ""])).digest("hex");

/** What was said before about this answer; undefined when it was never asked, or was unsure. */
export function judged(ctx: Ctx, x: Asked): Judged | undefined {
  const r = ctx.db.prepare("SELECT verdict, fix FROM f_grading_fair WHERE question = ? AND answer = ?").get(questionKey(x), normalizeAnswer(x.answer)) as { verdict: "right" | "wrong" | "unsure"; fix: string | null } | undefined;
  return r === undefined || r.verdict === "unsure" ? undefined : { verdict: r.verdict, ...(r.fix === null ? {} : { fix: r.fix }) };
}

/** Asks about the answers not asked before and keeps what was said. While the AI is away the marking waits. */
export async function judgeNew(ctx: Ctx, list: readonly Asked[]): Promise<void> {
  const known = ctx.db.prepare("SELECT 1 FROM f_grading_fair WHERE question = ? AND answer = ?");
  const fresh = [...new Map(list.map((x) => [`${questionKey(x)}|${normalizeAnswer(x.answer)}`, x])).values()].filter((x) => known.get(questionKey(x), normalizeAnswer(x.answer)) === undefined).slice(0, AT_MOST);
  if (fresh.length === 0 || !budgetLeft(ctx)) return;
  try {
    const said = await askJudge(ctx.ai, fresh);
    const put = ctx.db.prepare("INSERT OR IGNORE INTO f_grading_fair (question, answer, verdict, fix, at) VALUES (?, ?, ?, ?, ?)");
    fresh.forEach((x, i) => {
      const s = said[i] ?? "unsure";
      put.run(questionKey(x), normalizeAnswer(x.answer), s === "unsure" ? s : s.verdict, s === "unsure" ? null : (s.fix ?? null), ctx.clock.now().toISOString());
    });
  } catch (err) {
    if (aiIsAway(err)) throw err;
    ctx.log.warn({ err: msgOf(err) }, "answers that are not the key's not judged");
  }
}
