import type { PrintedKey, QuestionPage } from "../domain/library.js";
import { BY_BOOK } from "../domain/keys.js";
import { normalizeLabel, type ExtractedAnswer, type KeyItem } from "../domain/scoring.js";
import type { LinglotServices } from "../services.js";

/** The answers of a page of the centre's books, loaded with the book (`domain/prepared-book.ts`): for a workbook page as its teachers corrected them. */
export function printedKeyOf({ library, keys }: Pick<LinglotServices, "library" | "keys">, q: QuestionPage): PrintedKey | undefined {
  const printed = library.printedKey(q);
  const own = q.workbook ? keys.forPage(q.bookId, q.page) : undefined;
  return own === undefined ? printed : { items: own.items, title: printed?.title ?? q.title };
}

/** The key was copied from a kept book and no teacher has touched it. */
export const isPrinted = (k: { approvedBy?: string }): boolean => k.approvedBy === BY_BOOK;

/**
 * The key's items for the answers read on a piece of work, under the labels of the work. One side may have less of the heading ("1" or
 * "Grammar 8" for "Unit 1 Grammar 8"): that is enough when it fits one exercise alone, of those no other label names in full (beside
 * "Vocabulary 1", a bare "1" is the other one).
 */
export function alignKey(items: readonly KeyItem[], answers: readonly Pick<ExtractedAnswer, "exercise" | "item">[]): KeyItem[] {
  const tight = (s: string): string => normalizeLabel(s).replace(/\s+/gu, "");
  const last = (s: string): string => normalizeLabel(s).split(/\s+/u).at(-1) ?? "";
  const heads = (s: string): string => normalizeLabel(s).split(/\s+/u).slice(0, -1).join(" ");
  const exercises = [...new Set(items.map((i) => i.exercise))];
  const exact = (said: string): string | undefined => exercises.find((e) => tight(e) === tight(said));
  const named = new Set(answers.map((a) => exact(a.exercise)));
  const exerciseOf = (said: string): string | undefined => {
    const same = exact(said);
    if (same !== undefined) return same;
    const near = exercises.filter((e) => !named.has(e) && last(e) === last(said) && (heads(e).endsWith(heads(said)) || heads(said).endsWith(heads(e))));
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
