import { z } from "zod";
import { aiIsAway } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { matchesKey, normalizeAnswer, normalizeLabel, oneLetterApart, type AnswerKey, type ExtractedAnswer } from "../../src/domain/scoring.js";
import { zoom, type Page } from "../../src/media/pages.js";
import { around } from "./check.js";
import { FEATURE_ID, labelKey, type Ctx } from "./engine.js";

const AGAIN_PROMPT = "answers-again";
/** The exercises of a page looked at once more at most. */
const MAX_EXERCISES = 12;

/** Read this surely from close up, an answer stands, whatever second reading comes with it. */
const PLAIN = 0.9;

/** What a look at a page needs. */
export type Looker = Pick<Ctx, "ai"> & { log: Pick<Ctx["log"], "warn"> };

/** What the closer look read for one item. */
export type SeenAgain = Pick<ExtractedAnswer, "answer" | "confidence" | "other">;

const againSchema = z.object({
  exercises: z
    .array(z.object({
      picture: z.number().int(),
      items: z.array(z.object({
        item: z.string().min(1).max(20),
        // Asked for first, or a crossed-out word ends up in the answer.
        struck: z.string().max(300).nullish(),
        answer: z.string().max(300), confidence: z.number().min(0).max(1), other: z.string().max(300).nullish(),
      })).max(80),
    }))
    .max(MAX_EXERCISES + 2),
});

/** Where the same answers come again and again in an exercise ("been", "gone"), they are what there is to choose from. */
function choicesOf(key: Pick<AnswerKey, "items">, exercise: string): string[] {
  const all = key.items.filter((k) => k.exercise === exercise && k.excluded !== true && k.open !== true).map((k) => normalizeAnswer(k.answers[0] ?? ""));
  const each = [...new Set(all)];
  return each.length > 1 && each.length <= all.length / 2 ? each : [];
}

/** The one choice meant by a line that also runs under the word beside it ("haven't been"). Two marked choices ("A, C") stay two. */
function meant(answer: string, choices: readonly string[]): string {
  const held = choices.filter((c) => normalizeAnswer(answer).split(" ").includes(c));
  return held.length === 1 && !choices.includes(normalizeAnswer(answer)) && !/[,;/]/u.test(answer) ? (held[0] as string) : answer;
}

/** One of the two readings has whole words the other has not ("have you ever bought", "have you bought"). */
function wordsMore(a: string, b: string): boolean {
  const [x, y] = [a, b].map((s) => normalizeAnswer(s).split(" ")).sort((p, q) => p.length - q.length) as [string[], string[]];
  let at = 0;
  for (const w of y) if (w === x[at]) at++;
  return x.length < y.length && at === x.length;
}

/**
 * What the closer look at one item says. Another reading (the right answer read at `first`, or its own second one) is a doubt unless this
 * one is plain; it stays a doubt when whole words tell it from the right answer, since a word crossed out and one put right look alike. No
 * doubt where one letter does: "sang" for "sung" is a letter hard to read, and the right one counts (asked, the child would name it);
 * "writen" is a letter left out, which nobody reads into a word that has it.
 */
function readingOf(i: { answer: string; confidence: number; other?: string | null | undefined }, first: string, accepted: readonly string[], unsureBelow: number): SeenAgain {
  const right = (s: string): boolean => matchesKey(s, accepted, { strictSpelling: true });
  const [answer, other] = [i.answer.normalize("NFC"), right(first) ? first : i.other?.normalize("NFC")];
  const plain = i.confidence >= PLAIN && !(right(first) && wordsMore(answer, first));
  if (!other || right(answer) || plain) return { answer, confidence: i.confidence };
  const apart = right(other) ? oneLetterApart(answer, other) : undefined;
  if (apart === "another") return { answer: other, confidence: PLAIN };
  if (apart === "missing" && i.confidence >= unsureBelow) return { answer, confidence: i.confidence };
  return { answer, other, confidence: Math.min(i.confidence, unsureBelow - 0.05) };
}

/** The exercises the student did something in. */
function done(key: Pick<AnswerKey, "items">, read: readonly ExtractedAnswer[]): string[] {
  const written = new Set(read.filter((a) => a.answer.trim() !== "").map(labelKey));
  return [...new Set(key.items.filter((k) => k.excluded !== true && written.has(labelKey(k))).map((k) => k.exercise))].slice(0, MAX_EXERCISES);
}

/**
 * Reads every exercise that was done once more, enlarged, before it is marked. On a whole page a crossed-out word is taken for part of the
 * answer, gaps that stand out of order change places, and where the student underlined the wrong word the right one is read; from close up
 * they are read as they are. One call for all the exercises of the page. Returns what counts instead of the first reading, by `labelKey`.
 */
export async function lookAgain(ctx: Looker, page: Page, key: Pick<AnswerKey, "items">, read: readonly ExtractedAnswer[], unsureBelow: number): Promise<Map<string, SeenAgain>> {
  const parts = done(key, read).flatMap((exercise) => {
    const part = around(read.filter((a) => normalizeLabel(a.exercise) === normalizeLabel(exercise)));
    return part === undefined ? [] : [{ exercise, part }];
  });
  const seen = new Map<string, SeenAgain>();
  if (parts.length === 0) return seen;
  const items = (exercise: string): string => key.items.filter((k) => k.exercise === exercise).map((k) => k.item).join(", ");
  const accepted = new Map(key.items.map((k) => [labelKey(k), k.answers]));
  const first = new Map(read.map((a) => [labelKey(a), a]));
  try {
    const images: string[] = [];
    for (const [i, p] of parts.entries()) images.push(await zoom(page, p.part, `again${i + 1}`));
    const system = parts.map((p, i) => `ảnh / picture ${i + 1}: bài / exercise ${p.exercise}, câu / items ${items(p.exercise)}`).join("\n");
    const got = await ctx.ai.extract(againSchema, { images, system }, { tier: "vision", feature: FEATURE_ID, prompt: AGAIN_PROMPT, effort: "low", maxTokens: 8192, timeoutMs: 120_000 });
    for (const e of got.exercises) {
      const exercise = parts[e.picture - 1]?.exercise;
      if (exercise === undefined) continue;
      // One answer in the whole exercise, and none from close up: that one was the print.
      const undone = e.items.every((i) => i.answer.trim() === "") && read.filter((a) => normalizeLabel(a.exercise) === normalizeLabel(exercise) && a.answer.trim() !== "").length < 2;
      const choices = choicesOf(key, exercise);
      for (const one of e.items) {
        const i = { ...one, answer: meant(one.answer, choices) };
        const at = labelKey({ exercise, item: i.item });
        const before = first.get(at)?.answer ?? "";
        if (undone) seen.set(at, { answer: "", confidence: 1 });
        else if (i.answer.trim() === "" && before.trim() !== "") seen.set(at, { answer: before, confidence: unsureBelow - 0.05 });
        else seen.set(at, readingOf(i, before, accepted.get(at) ?? [], unsureBelow));
      }
    }
  } catch (err) {
    if (aiIsAway(err)) throw err;
    ctx.log.warn({ err: msgOf(err) }, "the closer look at a page failed; its first reading is kept");
  }
  return seen;
}
