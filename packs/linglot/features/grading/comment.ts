import { z } from "zod";
import { foldVi, type Bi, type PersonaSettings } from "@linglot/core";
import type { GradedPage } from "../../src/domain/gradings.js";
import { formatScore, normalizeAnswer, normalizeLabel } from "../../src/domain/scoring.js";
import type { GradingSettings } from "./settings.js";

/** The prompt file (`prompts/grading-comment.v1.md`) the writer tier reads. */
export const COMMENT_PROMPT = "grading-comment";
/** A comment longer than this is not used (one or two sentences). */
const MAX_COMMENT = 300;

const commentSchema = z.object({ vi: z.string().min(1).max(MAX_COMMENT * 2), en: z.string().min(1).max(MAX_COMMENT * 2) });

/**
 * What the writer tier is given, and all a comment may name (feature design §5.1 step 4): the score, the wrong items with
 * the student's answer and the key, the exercises of the work, the voice and the GV's title. No name, no other student.
 */
export type CommentFacts = {
  /** Out of 10; absent when no item is graded. */
  score?: number;
  /** Every graded item right, nothing unsure or wrong. */
  perfect: boolean;
  wrong: { exercise: string; item: string; answer: string; key?: string }[];
  exercises: string[];
  voice: GradingSettings["commentVoice"];
  /** The GV's Vietnamese title ("cô", "thầy"). */
  title: string;
};

export function commentFactsOf(pages: readonly GradedPage[], score: number | undefined, voice: CommentFacts["voice"], title: string): CommentFacts {
  const items = pages.flatMap((p) => p.items);
  const wrong = items
    .filter((i) => i.verdict === "wrong")
    .map((i) => {
      const w: CommentFacts["wrong"][number] = { exercise: i.exercise, item: i.item, answer: i.answer };
      if (i.key !== undefined) w.key = i.key;
      return w;
    });
  const exercises = [...new Set(items.filter((i) => i.verdict !== "excluded").map((i) => i.exercise))];
  const perfect = score !== undefined && wrong.length === 0 && !items.some((i) => i.verdict === "unsure");
  const f: CommentFacts = { perfect, wrong, exercises, voice, title };
  if (score !== undefined) f.score = score;
  return f;
}

/** The comment from the templates: praise for a perfect page, else the score and "Em xem lại các câu cô đánh dấu nhé". */
export function templateComment(both: (name: string, data: Record<string, unknown>) => Bi, f: CommentFacts): Bi {
  const data: Record<string, unknown> = { title: { vi: f.title, en: "your teacher" } };
  if (f.score !== undefined) data.score = { vi: formatScore(f.score, "vi"), en: formatScore(f.score, "en") };
  return both(f.perfect ? "comment-perfect" : "comment-plain", data);
}

// --- the check ---------------------------------------------------------------------------------------------------------------

const NUMBER_RE = /\d+(?:[.,]\d+)?/gu;
const LIST = String.raw`[0-9]{1,3}[a-z]?(?:\s*(?:,|va|and|&|or|hoac)\s*[0-9]{1,3}[a-z]?)*`;
/** "bài 2 câu 9", "exercise 2, item 9", "bai 2 cau 3 va 5" (folded). */
const PAIR_RE = new RegExp(String.raw`\b(?:bai|exercise|ex\.?)\s*([0-9]{1,3}[a-z]?)\W{0,3}\s*(?:cau|items?|questions?|q\.?|numbers?|no\.?)\s*(${LIST})`, "gu");
/** "câu 9", "items 3 and 5" (folded). */
const ITEM_RE = new RegExp(String.raw`\b(?:cau|items?|questions?|numbers?)\s*(${LIST})`, "gu");
/** "bài 2", "exercise 2" (folded); "bài làm" is not an exercise. */
const EXERCISE_RE = /\b(?:bai|exercises?)\s*([0-9]{1,3}[a-z]?)\b/gu;
/** Words in quotes: "went", “went”, 'went', ‘went’ (an apostrophe inside a word is not a quote). */
const QUOTED_RE = /["“”]([^"“”\n]{1,80})["“”]|(?:^|[\s(:])['‘]([^'‘’\n]{1,80})['’](?=$|[\s.,!?;:)])/gu;
/** Words about the student rather than the work, or comparing with others (feature design §5.1 step 4). */
const JUDGING_RE =
  /(?:giỏi|kém|thông minh|dốt|lười|chậm hiểu|bạn khác|các bạn|cả lớp|nhất lớp|hơn bạn|\bsmart\b|\bclever\b|\btalented\b|\bgifted\b|\blazy\b|\bstupid\b|\bweak\b|\bclassmates?\b|\bother students\b|\bothers\b|\bbest in\b)/iu;
/** Capitalised words a comment may start a sentence with, or use for the speaker (folded). Names are not here. */
const PLAIN_WORDS = new Set([
  "em", "co", "thay", "anh", "chi", "bai", "lan", "ca", "rat", "hay", "nho", "chu", "con", "khi", "nhung", "va", "cau", "diem", "dung", "tot",
  "i", "you", "your", "well", "great", "good", "nice", "next", "look", "check", "review", "remember", "keep", "try", "watch", "practise", "practice",
  "excellent", "every", "all", "in", "for", "exercise", "item", "items", "please", "pay", "be", "take", "read", "the", "this", "a", "score", "perfect",
  "wonderful", "careful", "go", "when", "only", "just", "almost", "most", "so", "and", "but", "yes", "do", "dont", "its", "lets", "youre", "youve",
]);

/** Praise on a perfect page is at most this long. */
const MAX_PRAISE = 160;
/** Advice, which a perfect page does not get (folded): "xem lại", "kiểm tra", "lần sau", "check", "next time"… */
const ADVICE_RE =
  /\b(?:xem lai|on lai|kiem tra|soat lai|sua lai|sua loi|lan sau|chu y|luu y|can than hon|nho (?:xem|on|kiem|chu|doc|viet|hoc)|mac loi|sai|review|revise|check|remember|next time|look again|don'?t forget|careful|mistakes?|errors?|wrong|practi[sc]e|watch out)\b/u;

const numKey = (s: string): string => String(Number(s.replace(",", ".")));
const splitList = (s: string): string[] => s.split(/\s*(?:,|\bva\b|\band\b|&|\bor\b|\bhoac\b)\s*/u).map((x) => x.trim()).filter((x) => x !== "");

/**
 * Why `text` is not a comment the facts allow, or undefined when it is: one or two sentences of at most 300 characters;
 * every exercise it names is one of the work's, every item it names is a wrong one, every number is in the facts (the
 * score, the labels, the answers and keys of wrong items, or 10), every word in quotes is a wrong item's answer or key,
 * every capitalised word is in the facts or a plain word; nothing about ability and no comparison. On a perfect page it
 * is short praise only: no exercise or item, no number but the score, no advice. Strict on purpose: a false alarm only
 * means the template comment is used.
 */
export function commentProblem(text: string, f: CommentFacts): string | undefined {
  const t = text.trim();
  if (t === "") return "empty";
  if (t.length > MAX_COMMENT) return "too long";
  const sentences = t.split(/[.!?…]+(?:\s+|$)/u).filter((s) => s.trim() !== "").length;
  if (sentences > 2) return `${sentences} sentences`;
  if (JUDGING_RE.test(t.normalize("NFC").toLowerCase())) return "about the student, not the work";

  const folded = foldVi(t);
  if (f.perfect) {
    if (t.length > MAX_PRAISE) return "praise only: too long";
    if (ADVICE_RE.test(folded)) return "praise only: advice";
    if (new RegExp(PAIR_RE.source, "u").test(folded) || new RegExp(ITEM_RE.source, "u").test(folded) || new RegExp(EXERCISE_RE.source, "u").test(folded)) return "praise only: names an exercise or item";
    const score = f.score === undefined ? undefined : numKey(String(f.score));
    for (const m of folded.matchAll(NUMBER_RE)) if (numKey(m[0]) !== score) return `praise only: number ${m[0]}`;
  }
  const wrongPairs = new Set(f.wrong.map((w) => `${normalizeLabel(w.exercise)}\u0000${normalizeLabel(w.item)}`));
  const wrongItems = new Set(f.wrong.map((w) => normalizeLabel(w.item)));
  const exercises = new Set(f.exercises.map((e) => normalizeLabel(e)));
  for (const m of folded.matchAll(PAIR_RE)) {
    const ex = normalizeLabel(m[1] ?? "");
    if (!exercises.has(ex)) return `exercise ${ex}`;
    for (const it of splitList(m[2] ?? "")) if (!wrongPairs.has(`${ex}\u0000${normalizeLabel(it)}`)) return `item ${ex}/${it} is not wrong`;
  }
  for (const m of folded.matchAll(ITEM_RE)) for (const it of splitList(m[1] ?? "")) if (!wrongItems.has(normalizeLabel(it))) return `item ${it} is not wrong`;
  for (const m of folded.matchAll(EXERCISE_RE)) if (!exercises.has(normalizeLabel(m[1] ?? ""))) return `exercise ${m[1] ?? ""}`;

  const factText = [f.score === undefined ? "" : String(f.score), "10", ...f.exercises, ...f.wrong.flatMap((w) => [w.exercise, w.item, w.answer, w.key ?? ""])].join(" ");
  const numbers = new Set([...foldVi(factText).matchAll(NUMBER_RE)].map((m) => numKey(m[0])));
  for (const m of folded.matchAll(NUMBER_RE)) if (!numbers.has(numKey(m[0]))) return `number ${m[0]}`;

  const quotable = new Set([...f.wrong.flatMap((w) => [w.answer, w.key ?? ""]), ...f.exercises].map(normalizeAnswer).filter((s) => s !== ""));
  for (const m of t.matchAll(QUOTED_RE)) {
    const q = normalizeAnswer(m[1] ?? m[2] ?? "");
    if (!quotable.has(q)) return `quoted "${q}"`;
  }

  const words = new Set(foldVi([factText, f.title].join(" ")).split(/[^\p{L}\p{N}]+/u).filter((w) => w !== ""));
  for (const m of t.matchAll(/\p{Lu}[\p{L}\p{M}'’]*/gu)) {
    const w = foldVi(m[0]).replace(/['’]/gu, "");
    if (!words.has(w) && !PLAIN_WORDS.has(w)) return `name ${m[0]}`;
  }
  return undefined;
}

// --- writing it ----------------------------------------------------------------------------------------------------------------

export type CommentDeps = {
  ai: { extract<T>(schema: z.ZodType<T>, input: { text: string; system?: string }, o: { tier: "writer"; feature: string; prompt: string }): Promise<T> };
  /** False when the month's budget leaves no room for a call: the template is used, no call is made. */
  budgetLeft: () => boolean;
  both: (name: string, data: Record<string, unknown>) => Bi;
  feature: string;
  log?: { warn(obj: Record<string, unknown>, msg?: string): void };
};

/**
 * The comment of a grading (feature design §5.1 step 4; plan Q-13): the writer tier phrases one or two sentences from the
 * facts only; then the check (`commentProblem`) on both languages. A comment that fails it, and any comment when nothing is
 * graded, the budget is used up or the AI fails, is the template one. The check, not the prompt, is the guarantee.
 */
export async function writeComment(d: CommentDeps, f: CommentFacts): Promise<Bi> {
  const template = templateComment(d.both, f);
  if (f.score === undefined || !d.budgetLeft()) return template;
  let out: Bi;
  try {
    out = await d.ai.extract(commentSchema, { text: `FACTS:\n${JSON.stringify(f, null, 2)}` }, { tier: "writer", feature: d.feature, prompt: COMMENT_PROMPT });
  } catch (err) {
    d.log?.warn({ err: err instanceof Error ? err.message : String(err) }, "grading comment: writer unavailable, template used");
    return template;
  }
  const c = { vi: out.vi.normalize("NFC").trim(), en: out.en.normalize("NFC").trim() };
  const why = commentProblem(c.vi, f) ?? commentProblem(c.en, f);
  if (why !== undefined) {
    d.log?.warn({ why }, "grading comment: states something not in the facts, template used");
    return template;
  }
  return c;
}

/** The GV's Vietnamese title for the class's comment: their own from `persona.titles`, else "cô". */
export function gvTitleOf(persona: Pick<PersonaSettings, "titles"> | undefined, gvId: string | undefined): string {
  const own = gvId !== undefined ? persona?.titles[gvId] : undefined;
  return own !== undefined && own.trim() !== "" ? own.trim() : "cô";
}
