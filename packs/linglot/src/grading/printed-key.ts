import { z } from "zod";
import type { FeatureCtx } from "@linglot/core";
import type { PrintedKey, QuestionPage } from "../domain/library.js";
import { distinctExercises, normalizeLabel, type ExtractedAnswer, type KeyItem } from "../domain/scoring.js";
import type { LinglotServices } from "../services.js";

/**
 * The answers the centre's own books print for a page: a teacher's book with the workbook's key at the back and the student's book
 * answers beside its pages. Copied once per page (`book-key.v1.md`) and kept; for a workbook page they become its answer key.
 */
type Ctx = FeatureCtx<LinglotServices>;

const PROMPT = "book-key";
/** Who made such a key: nobody approved it, the book did. */
const BY_BOOK = "library";

const keySchema = z.object({
  exercises: z
    .array(z.object({ exercise: z.string().min(1).max(40), items: z.array(z.object({ item: z.string().min(1).max(20), answers: z.array(z.string().max(400)).max(12).default([]), open: z.boolean().optional() })).max(80) }))
    .max(40)
    .default([]),
});

function itemsOf(exercises: z.infer<typeof keySchema>["exercises"]): KeyItem[] {
  const out = new Map<string, KeyItem>();
  for (const ex of distinctExercises(exercises)) {
    for (const it of ex.items) {
      const [exercise, item] = [normalizeLabel(ex.exercise), normalizeLabel(it.item)];
      const answers = [...new Set(it.answers.map((a) => a.normalize("NFC").trim()).filter((a) => a !== ""))];
      const label = `${exercise}\u0000${item}`;
      if (exercise === "" || item === "" || answers.length === 0 || out.has(label)) continue;
      out.set(label, { exercise, item, answers, ...(it.open === true ? { open: true } : {}) });
    }
  }
  return [...out.values()];
}

/** The printed answers of this page; undefined when the books have none for it. A teacher's correction of it comes first. Throws what the AI client throws. */
export async function printedKeyOf(ctx: Ctx, q: QuestionPage, feature: string): Promise<PrintedKey | undefined> {
  const { library, keys } = ctx.pack;
  let key = library.printedKey(q);
  if (key === undefined) {
    const sheets = library.answerSheets(q);
    const [first] = sheets;
    // Not kept as "none" while the books are still being looked through.
    if (first === undefined) return undefined;
    const list = sheets.map((s, i) => `${i + 2}: ${s.title}`).join("; ");
    const got = await ctx.ai.extract(
      keySchema,
      { images: [q.path, ...sheets.map((s) => s.path)], system: `Chép đáp án in trong sách cho trang này / copy the printed answers of this page. Ảnh / picture 1: ${q.shown ? "Student's Book" : q.title}, trang / page ${q.page}. Trang đáp án / answer pages: ${list}.` },
      { tier: "vision", feature, prompt: PROMPT, maxTokens: 24_000, timeoutMs: 180_000, effort: "medium" },
    );
    key = { items: itemsOf(got.exercises), title: first.title };
    library.keepPrintedKey(q, key);
  }
  if (!q.workbook) return key.items.length > 0 ? key : undefined;
  const had = keys.forPage(q.bookId, q.page);
  if (had !== undefined) return { items: had.items, title: key.title };
  if (key.items.length === 0) return undefined;
  keys.approve(keys.draft({ bookId: q.bookId, page: q.page, items: key.items, by: BY_BOOK }).id, BY_BOOK);
  return key;
}

/** The key was copied from a kept book and no teacher has touched it. */
export const isPrinted = (k: { approvedBy?: string }): boolean => k.approvedBy === BY_BOOK;

/**
 * The key's items for the answers read on a piece of work, under the labels of the work. The heading may be written on one side only
 * ("Vocabulary 1" and "1"): the number is enough when one exercise alone has it.
 */
export function alignKey(items: readonly KeyItem[], answers: readonly Pick<ExtractedAnswer, "exercise" | "item">[]): KeyItem[] {
  const tight = (s: string): string => normalizeLabel(s).replace(/\s+/gu, "");
  const last = (s: string): string => normalizeLabel(s).split(/\s+/u).at(-1) ?? "";
  const heads = (s: string): string => normalizeLabel(s).split(/\s+/u).slice(0, -1).join(" ");
  const exercises = [...new Set(items.map((i) => i.exercise))];
  const exerciseOf = (said: string): string | undefined => {
    const exact = exercises.find((e) => tight(e) === tight(said));
    if (exact !== undefined) return exact;
    const near = exercises.filter((e) => last(e) === last(said) && (heads(e) === "" || heads(said) === ""));
    return near.length === 1 ? near[0] : undefined;
  };
  const out = new Map<string, KeyItem>();
  for (const a of answers) {
    const exercise = exerciseOf(a.exercise);
    const hit = exercise === undefined ? undefined : items.find((i) => i.exercise === exercise && tight(i.item) === tight(a.item));
    if (hit !== undefined) out.set(`${normalizeLabel(a.exercise)}\u0000${normalizeLabel(a.item)}`, { ...hit, exercise: a.exercise, item: a.item });
  }
  return [...out.values()];
}
