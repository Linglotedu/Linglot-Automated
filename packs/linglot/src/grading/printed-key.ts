import type { PrintedKey, QuestionPage } from "../domain/library.js";
import { BY_BOOK } from "../domain/keys.js";
import { labelKey, normalizeLabel, type ExtractedAnswer, type KeyItem } from "../domain/scoring.js";
import type { LinglotServices } from "../services.js";

/** The answers of a page of the centre's books, loaded with the book (`domain/prepared-book.ts`): for a workbook page as its teachers corrected them. */
export function printedKeyOf({ library, keys }: Pick<LinglotServices, "library" | "keys">, q: QuestionPage): PrintedKey | undefined {
  const printed = library.printedKey(q);
  const own = q.workbook ? keys.forPage(q.bookId, q.page) : undefined;
  return own === undefined ? printed : { items: own.items, title: printed?.title ?? q.title };
}

/** The key was copied from a kept book and no teacher has touched it. */
export const isPrinted = (k: { approvedBy?: string }): boolean => k.approvedBy === BY_BOOK;

const tight = (s: string): string => normalizeLabel(s).replace(/\s+/gu, "");

/**
 * The exercises of a key that each exercise of a piece of work (`labels`) may be. One side may have less of the heading ("1" or
 * "Grammar 8" for "Unit 1 Grammar 8"), and what another label names in full is out: beside "Vocabulary 1", a bare "1" is the other one.
 */
export function exercisesLike(items: readonly KeyItem[], labels: readonly string[]): (said: string) => string[] {
  const last = (s: string): string => normalizeLabel(s).split(/\s+/u).at(-1) ?? "";
  const heads = (s: string): string => normalizeLabel(s).split(/\s+/u).slice(0, -1).join(" ");
  const exercises = [...new Set(items.map((i) => i.exercise))];
  const exact = (said: string): string[] => exercises.filter((e) => tight(e) === tight(said));
  const named = new Set(labels.flatMap(exact));
  return (said) => {
    const same = exact(said);
    return same.length > 0 ? same : exercises.filter((e) => !named.has(e) && last(e) === last(said) && (heads(e).endsWith(heads(said)) || heads(said).endsWith(heads(e))));
  };
}

type Label = Pick<ExtractedAnswer, "exercise" | "item">;
/** The key's item for each of these answers; none for an exercise that may be two of the key's. */
function itemFor(items: readonly KeyItem[], answers: readonly Label[]): (a: Label) => KeyItem | undefined {
  const like = exercisesLike(items, answers.map((a) => a.exercise));
  return (a) => {
    const [exercise, ...others] = like(a.exercise);
    return others.length > 0 ? undefined : items.find((i) => i.exercise === exercise && tight(i.item) === tight(a.item));
  };
}

/** The key's items for the answers read on a piece of work, under the labels of the work. */
export function alignKey(items: readonly KeyItem[], answers: readonly Label[]): KeyItem[] {
  const [of, out] = [itemFor(items, answers), new Map<string, KeyItem>()];
  for (const a of answers) {
    const hit = of(a);
    if (hit !== undefined) out.set(labelKey(a), { ...hit, exercise: a.exercise, item: a.item });
  }
  return [...out.values()];
}

/** The answers under the labels the key has for them; one the key does not have keeps its own. */
export function underKey(items: readonly KeyItem[], answers: readonly ExtractedAnswer[]): ExtractedAnswer[] {
  const of = itemFor(items, answers);
  return answers.map((a) => {
    const hit = of(a);
    return hit === undefined ? a : { ...a, exercise: hit.exercise, item: hit.item };
  });
}
