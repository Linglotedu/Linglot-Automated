import { z } from "zod";
import { aiIsAway } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { matchesKey, normalizeAnswer, normalizeLabel, oneLetterApart, wordsOf, type AnswerKey, type Box, type ExtractedAnswer } from "../../src/domain/scoring.js";
import { asSquare, offSquare, PAGE_CALL, zoom, type Page } from "../../src/media/pages.js";
import { around } from "./check.js";
import { boxOf, FEATURE_ID, labelKey, type Ctx } from "./engine.js";

const AGAIN_PROMPT = "answers-again";
/** The exercises of a page looked at once more at most. */
const MAX_EXERCISES = 12;

/** Read this surely from close up, an answer stands, whatever second reading comes with it. */
const PLAIN = 0.9;

/** What a look at a page needs. */
export type Looker = Pick<Ctx, "ai"> & { log: Pick<Ctx["log"], "warn"> };

/** What the book says of an exercise on this page: the part it has, and whether most of its questions have their place there. */
export type InBook = (exercise: string, questions: number) => { part: Box | undefined; placed: boolean };

/** What the closer look read for one item, and where on the page it saw it. */
export type SeenAgain = Pick<ExtractedAnswer, "answer" | "confidence" | "other" | "box">;

/**
 * What the second look at a page changed (`f_grading_pages.looks_json`): how many answers were looked at twice, and those it says something else
 * of, with whether each reading is right by the key (null: no key). It shows where a second look is needed at all.
 */
export type Looks = { twice: number; changed: { at: string; first: string; sure: number; right: boolean | null; now: string; nowRight: boolean | null; doubt?: true }[] };

export function looksOf(key: Pick<AnswerKey, "items">, first: readonly ExtractedAnswer[], seen: ReadonlyMap<string, SeenAgain>): Looks {
  const answers = new Map(key.items.map((k) => [labelKey(k), k.answers]));
  const right = (at: string, s: string): boolean | null => ((answers.get(at) ?? []).length === 0 ? null : matchesKey(s, answers.get(at) ?? [], { strictSpelling: true }));
  const both = first.flatMap((f) => { const [at, now] = [labelKey(f), seen.get(labelKey(f))]; return now === undefined ? [] : [{ at, f, now }]; });
  return {
    twice: both.length,
    changed: both.filter(({ f, now }) => normalizeAnswer(f.answer) !== normalizeAnswer(now.answer) || (now.other !== undefined && f.other === undefined)).map(({ at, f, now }) => ({
      at, first: f.answer, sure: f.confidence, right: right(at, f.answer), now: now.answer, nowRight: right(at, now.answer), ...(now.other === undefined ? {} : { doubt: true as const }),
    })),
  };
}

const againSchema = z.object({
  exercises: z
    .array(z.object({
      picture: z.number().int(),
      items: z.array(z.object({
        item: z.string().min(1).max(20),
        // Asked for first, or a crossed-out word ends up in the answer.
        struck: z.string().max(300).nullish(),
        answer: z.string().max(300), confidence: z.number().min(0).max(1), other: z.string().max(300).nullish(),
        /** On the cut-out, not on the page. */
        box_2d: z.array(z.number()).default([]),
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

const same = (a: string, b: string): boolean => normalizeAnswer(a) === normalizeAnswer(b);
/** How far the middles of two places are from each other. */
const apart = (a: Box, b: Box): number => Math.hypot(a.x + a.w / 2 - b.x - b.w / 2, a.y + a.h / 2 - b.y - b.h / 2);
/** A place on a cut-out, as a place on its page. What is a line too high or too low on a whole page is hardly off from close up. */
const onPage = (part: Box, at: Box): Box => ({ x: part.x + at.x * part.w, y: part.y + at.y * part.h, w: at.w * part.w, h: at.h * part.h });

/** One item from close up, beside what the whole page showed for it. */
type Twice = { answer: string; box: Box | undefined; before: ExtractedAnswer | undefined };
/**
 * The same two words at the same two places, each under the other's number: the numbers are small, or the gaps stand out of order. What is
 * written there is sure then; which question it answers is not.
 */
function changedPlaces(a: Twice, b: Twice): boolean {
  const [p, q] = [a.before, b.before];
  if (a.box === undefined || b.box === undefined || p?.box === undefined || q?.box === undefined || a.answer.trim() === "" || b.answer.trim() === "") return false;
  return same(a.answer, q.answer) && same(b.answer, p.answer) && !same(a.answer, b.answer) && apart(a.box, q.box) < apart(a.box, p.box) && apart(b.box, p.box) < apart(b.box, q.box);
}

/** One of the two readings has whole words the other has not ("have you ever bought", "have you bought"), with commas between them or without. */
function wordsMore(a: string, b: string): boolean {
  const [x, y] = [a, b].map(wordsOf).sort((p, q) => p.length - q.length) as [string[], string[]];
  let at = 0;
  for (const w of y) if (w === x[at]) at++;
  return x.length < y.length && at === x.length;
}

/** The closer look left out whole words of what the whole page showed. */
const lacks = (now: string, first: string): boolean => wordsOf(now).length < wordsOf(first).length && wordsMore(now, first);

/**
 * A mistake the whole page surely showed (`before`), gone from close up: a reader puts a child's mistake right without noticing it. The answer
 * counts, and the teachers hear of it. No doubt where the difference explains itself: a word that was crossed out, print taken into the
 * answer, or the answer of another gap (`elsewhere`).
 */
function putRight(answer: string, struck: string, before: ExtractedAnswer, elsewhere: readonly string[]): boolean {
  const [now, then] = [normalizeAnswer(answer), normalizeAnswer(before.answer)];
  if (before.confidence < PLAIN || then === "" || then === normalizeAnswer(struck) || oneLetterApart(now, then) !== undefined) return false;
  const [kept, gone] = [new Set(wordsOf(now)), new Set(wordsOf(struck))];
  if (gone.size > 0 && wordsOf(then).every((w) => kept.has(w) || gone.has(w))) return false;
  return !(then.length > now.length && wordsMore(now, then)) && !elsewhere.some((x) => normalizeAnswer(x) === then);
}

/**
 * What the closer look at one item says. Another reading (the right answer read at `first`, or its own second one) is a doubt unless this
 * one is plain; it stays a doubt when whole words tell it from the right answer, since a word crossed out and one put right look alike. No
 * doubt where one letter does: "sang" for "sung" is a letter hard to read, and the right one counts (asked, the child would name it);
 * "writen" is a letter left out, which nobody reads into a word that has it. For "gardoen" the right one counts however plain that one is, and
 * the teachers hear of it: a letter too many is mostly a stroke from the line above.
 *
 * Counted on 3,054 pairs of readings of real pages (30/12/2026): where one look lacks a letter of the right answer and the other has it, the child
 * left it out in 8 of 10, and on the first real homework in one or two of three. So where only `first` surely showed such a slip the right one counts
 * and the teachers hear of it: a right answer marked wrong is the worse mistake. A mistake both saw while this one wavers counts and is told, but
 * for one letter taken for another. A right answer both saw stands in 21 of 22: as sure as the surer of them says. And one that
 * neither the whole page nor this look's own second reading bears out is a doubt: "A" where two rings were seen and this look says A or C.
 */
function readingOf(i: { answer: string; confidence: number; other?: string | null | undefined; struck?: string | null | undefined }, before: Pick<ExtractedAnswer, "answer" | "confidence"> | undefined, right: (s: string) => boolean, unsureBelow: number): SeenAgain {
  const first = before?.answer ?? "", own = i.other?.normalize("NFC") ?? "";
  if (before !== undefined && first.trim() !== "") {
    const agreed = same(i.answer, first), told = unsureBelow - 0.05;
    if (right(first) && (agreed || (same(own, first) && lacks(i.answer, first)))) return { answer: first, confidence: Math.max(i.confidence, before.confidence) };
    if (!right(first) && before.confidence >= unsureBelow) {
      if (agreed && own !== "" && right(own) && oneLetterApart(first, own) !== "another" && i.confidence < unsureBelow) return { answer: first, confidence: told };
      if (right(i.answer) && oneLetterApart(first, i.answer) === "missing" && !same(first, i.struck ?? "")) return { answer: i.answer, other: first, confidence: told };
    }
    if (right(i.answer) && !right(first) && own !== "" && !right(own) && i.confidence < PLAIN) return { answer: i.answer, other: own, confidence: told };
  }
  const [answer, other] = [i.answer.normalize("NFC"), right(first) ? first : own];
  const plain = i.confidence >= PLAIN && !(right(first) && wordsMore(answer, first));
  if (!other || right(answer)) return { answer, confidence: i.confidence };
  const apart = right(other) ? oneLetterApart(answer, other) : undefined;
  if (apart === "extra") return { answer: other, other: answer, confidence: unsureBelow - 0.05 };
  if (plain) return { answer, confidence: i.confidence };
  if (apart === "another") return { answer: other, confidence: PLAIN };
  if (apart === "missing" && i.confidence >= unsureBelow) return { answer, confidence: i.confidence };
  return { answer, other, confidence: Math.min(i.confidence, unsureBelow - 0.05) };
}

/** The part of the page that holds both. */
function joined(a: Box, b: Box): Box {
  const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** The exercises the student did something in. */
function done(key: Pick<AnswerKey, "items">, read: readonly ExtractedAnswer[]): string[] {
  const written = new Set(read.filter((a) => a.answer.trim() !== "").map(labelKey));
  return [...new Set(key.items.filter((k) => k.excluded !== true && written.has(labelKey(k))).map((k) => k.exercise))].slice(0, MAX_EXERCISES);
}

/**
 * Reads every exercise that was done once more, enlarged, before it is marked. On a whole page a crossed-out word is taken for part of the
 * answer, gaps that stand out of order change places, and where the student underlined the wrong word the right one is read; from close up
 * they are read as they are. Each exercise is a call of its own: asked for all at once, the model took one picture for another, or thought until
 * it had no room left for the answer, and the page was paid for twice. One that fails keeps its first reading. Returns what counts instead of the
 * first reading, by `labelKey`; undefined where not one of its answers is found again: they stand somewhere else, and other exercises were cut out.
 * `book`: with it an exercise is cut out whole; cut off half-way, five of twelve ringed words were missed. And where it says on which line each
 * answer stands, a free model may read it: only the places of that one are worse.
 */
export async function lookAgain(ctx: Looker, page: Page, key: Pick<AnswerKey, "items">, read: readonly ExtractedAnswer[], unsureBelow: number, book?: InBook): Promise<Map<string, SeenAgain> | undefined> {
  const parts = done(key, read).flatMap((exercise) => {
    const own = (a: ExtractedAnswer): boolean => normalizeLabel(a.exercise) === normalizeLabel(exercise);
    const { part, placed } = book?.(exercise, key.items.filter((k) => k.exercise === exercise).length) ?? { part: undefined, placed: false };
    const both = [around(read.filter(own), read.filter((a) => !own(a))), part].flatMap((b) => (b === undefined ? [] : [b]));
    return both[0] === undefined ? [] : [{ exercise, part: both.reduce(joined), placed }];
  });
  const seen = new Map<string, SeenAgain>();
  if (parts.length === 0) return seen;
  const accepted = new Map(key.items.map((k) => [labelKey(k), k.answers]));
  const first = new Map(read.map((a) => [labelKey(a), a]));
  const written = (exercise: string): number => read.filter((a) => normalizeLabel(a.exercise) === normalizeLabel(exercise) && a.answer.trim() !== "").length;
  let found = 0;
  const looks = await Promise.allSettled(parts.map(async ({ exercise, part, placed }, i) => {
    const cut = await asSquare(await zoom(page, part, `again${i + 1}`));
    const system = `ảnh / picture 1: bài / exercise ${exercise}, câu / items ${key.items.filter((k) => k.exercise === exercise).map((k) => k.item).join(", ")}`;
    const got = await ctx.ai.extract(againSchema, { images: [cut.path], system }, { tier: "vision", feature: FEATURE_ID, prompt: AGAIN_PROMPT, effort: "low", exactPlaces: !placed, ...PAGE_CALL });
    // An exercise in two columns may come back as two; the first of each number counts.
    const given = got.exercises.flatMap((e) => e.items).filter((i, n, all) => all.findIndex((x) => normalizeLabel(x.item) === normalizeLabel(i.item)) === n);
    return { exercise, part, high: cut.high, given };
  }));
  for (const look of looks) {
    if (look.status === "rejected") {
      if (aiIsAway(look.reason)) throw look.reason;
      ctx.log.warn({ err: msgOf(look.reason) }, "the closer look at an exercise failed; its first reading is kept");
      continue;
    }
    const { exercise, part, high, given } = look.value;
    // One answer in the whole exercise, and none from close up: that one was the print.
    const undone = given.every((i) => i.answer.trim() === "") && written(exercise) < 2;
    const choices = choicesOf(key, exercise);
    const items = given.map((i) => {
      const at = labelKey({ exercise, item: i.item });
      const place = boxOf({ box_2d: offSquare(i.box_2d, high) });
      const right = (s: string): boolean => matchesKey(s, accepted.get(at) ?? [], { strictSpelling: true });
      return { ...i, at, right, before: first.get(at), answer: meant(i.answer, choices), box: place === undefined ? undefined : onPage(part, place) };
    });
    for (const i of items) {
      const before = i.before?.answer ?? "";
      if (before.trim() !== "" && i.answer.trim() !== "" && (same(i.answer, before) || oneLetterApart(i.answer, before) !== undefined || wordsMore(i.answer, before))) found++;
      const other = items.find((x) => changedPlaces(i, x));
      // Where there is only "been" and "gone" to choose from, every answer stands in another gap too.
      const elsewhere = choices.length > 0 ? [] : items.filter((x) => x !== i).map((x) => x.answer);
      if (undone) seen.set(i.at, { answer: "", confidence: 1 });
      else if (i.answer.trim() === "" && before.trim() !== "") seen.set(i.at, { answer: before, confidence: unsureBelow - 0.05 });
      // A right answer would be lost to a number taken for the one beside it: either way of numbering the two counts, and it is a doubt.
      else if (other !== undefined && [i, other].some((x) => x.right(x.before?.answer ?? "") && !x.right(x.answer))) seen.set(i.at, { answer: before, other: i.answer, confidence: unsureBelow - 0.05 });
      else {
        const now = readingOf(i, i.before, i.right, unsureBelow);
        const quiet = i.before !== undefined && i.right(now.answer) && !i.right(before) && putRight(now.answer, i.struck ?? "", i.before, elsewhere);
        seen.set(i.at, { ...(quiet ? { answer: now.answer, other: before, confidence: unsureBelow - 0.05 } : now), ...(i.box === undefined ? {} : { box: i.box }) });
      }
    }
  }
  return found === 0 && looks.every((l) => l.status === "fulfilled") && parts.some((p) => written(p.exercise) > 1) ? undefined : seen;
}
