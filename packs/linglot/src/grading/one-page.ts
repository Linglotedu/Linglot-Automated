import { labelKey, normalizeLabel, type ExtractedAnswer, type KeyItem } from "../domain/scoring.js";
import { alignKey, exercisesLike, underKey } from "./printed-key.js";

/** The photos of one book page: its halves, or a better one sent later. They share its questions, so that none counts twice or is missed because the other photo has it. */

/** The photo a question counts on: the last with an answer to it, else the last that shows it; -1 when none does. */
export function countsOn(photos: readonly (readonly ExtractedAnswer[])[], question: string): number {
  const last = (written: boolean): number => photos.findLastIndex((p) => p.some((a) => labelKey(a) === question && (!written || a.answer.trim() !== "")));
  const answered = last(true);
  return answered >= 0 ? answered : last(false);
}

/** `again`: read with the page's questions beside it; none when the photo is not the page itself, or that reading failed. */
type PhotoRead = { first: readonly ExtractedAnswer[]; again?: readonly ExtractedAnswer[] | undefined };

/**
 * What counts of each photo. The `first` reading, made before the page was known, now and then misses a question or numbers the gaps another
 * way. It stays for a sheet that is not the page itself, and for what the key has no answer for.
 */
export function joinReadings(items: readonly KeyItem[], photos: readonly PhotoRead[]): ExtractedAnswer[][] {
  const read = photos.map(({ first, again }) => again ?? (photos.length === 1 ? first : underKey(items, first)));
  const has = new Set(read.flat().map(labelKey));
  const shown = new Set(photos.flatMap((p) => p.again ?? []).map((a) => a.exercise));
  const listed = items.filter((k) => shown.has(k.exercise));
  const all = photos.map(({ first, again }, i): readonly ExtractedAnswer[] => {
    if (again === undefined) return read[i] ?? [];
    // Listed and read on no photo: it is told as unread on the last with its exercise, never left out in silence.
    const unread = listed
      .filter((k) => !has.has(labelKey(k)) && photos.findLastIndex((p) => p.again?.some((a) => a.exercise === k.exercise)) === i)
      .map((k): ExtractedAnswer => ({ exercise: k.exercise, item: k.item, answer: "", confidence: 0 }));
    const here = new Set([...again, ...unread].map(labelKey));
    const [like, hits] = [exercisesLike(items, first.map((a) => a.exercise)), new Set(alignKey(items, first).map(labelKey))];
    const rest = first.flatMap((a) => {
      const exercise = like(a.exercise).find((e) => shown.has(e));
      if (exercise === undefined) return shown.has(normalizeLabel(a.exercise)) ? [] : [a];
      // A question beside all those of the list, read under the same numbers.
      const same = first.filter((x) => x.exercise === a.exercise && hits.has(labelKey(x))).length === listed.filter((k) => k.exercise === exercise && here.has(labelKey(k))).length;
      return same && !hits.has(labelKey(a)) && !has.has(labelKey({ exercise, item: a.item })) ? [{ ...a, exercise }] : [];
    });
    return [...again, ...unread, ...rest];
  });
  // The same number under a heading the key does not have may be another exercise: only its own questions are known to be the same.
  const keyed = new Set(items.map((k) => k.exercise));
  return all.map((a, i) => a.filter((x) => photos.length === 1 || !keyed.has(x.exercise) || countsOn(all, labelKey(x)) === i));
}
