import { matchesKey, normalizeLabel, type ExtractedAnswer, type KeyItem } from "../domain/scoring.js";
import { exercisesLike } from "./printed-key.js";

/** An exercise as it stands on a sheet, and an exercise of the book. */
type Block = { sheet: number; label: string; answers: ExtractedAnswer[] };
type Place<K> = { key: K; exercise: string; items: Map<string, KeyItem> };

/** So much is no chance: for a page that many answers in words, for an exercise beside it what `speaks` counts. */
const ENOUGH = 4;
const inWords = (a: ExtractedAnswer): boolean => /\p{L}{4}/u.test(a.answer);
/** "Listening 1" is on one page of a few, a bare "1" on every one. */
const telling = (b: Block): boolean => /\p{L}{3}/u.test(b.label);

/**
 * Answers handed in without the pages of the book (typed, or written on a sheet of paper), each exercise under the page and the label of the
 * key it answers. The answers themselves tell it: a page is found by those in words that are its key's, the other exercises are looked for
 * there and on the pages beside it, and one with little right goes by its heading. `rest` fits nowhere, or in more than one place.
 */
export function placeAnswers<K extends { page: number; items: readonly KeyItem[] }>(sheets: readonly (readonly ExtractedAnswer[])[], book: readonly K[]): { placed: { key: K; answers: ExtractedAnswer[] }[]; rest: ExtractedAnswer[] }[] {
  const blocks = sheets.flatMap((answers, sheet) =>
    [...new Set(answers.map((a) => a.exercise))].map((exercise): Block => ({ sheet, label: normalizeLabel(exercise), answers: answers.filter((a) => a.exercise === exercise) })),
  );
  const places = book.flatMap((key) =>
    [...new Set(key.items.map((i) => i.exercise))].map((exercise): Place<K> => ({ key, exercise, items: new Map(key.items.filter((i) => i.exercise === exercise).map((i) => [normalizeLabel(i.item), i])) })),
  );
  const at = new Map<Block, Place<K>>();
  const numbers = (b: Block): string[] => b.answers.map((a) => normalizeLabel(a.item));
  /** Another exercise has these questions of it. The same one may stand on two sheets: it goes on there, or was sent once more. */
  const free = (b: Block, p: Place<K>): boolean => ![...at].some(([x, place]) => place === p && (x.sheet === b.sheet || x.label !== b.label) && numbers(x).some((n) => numbers(b).includes(n)));
  const right = (b: Block, p: Place<K>): ExtractedAnswer[] => b.answers.filter((a) => a.answer.trim() !== "" && matchesKey(a.answer, p.items.get(normalizeLabel(a.item))?.answers ?? [], { strictSpelling: true }));
  const headed = (b: Block, p: Place<K>): boolean => p.exercise === b.label || p.exercise.startsWith(`${b.label} `);
  /** An answer in words that is right says much, a letter little, a wrong one speaks against it. */
  const speaks = (b: Block, p: Place<K>): number => {
    const hits = right(b, p);
    const wrong = b.answers.filter((a) => a.answer.trim() !== "").length - hits.length;
    return hits.reduce((n, a) => n + (inWords(a) ? ENOUGH : 1), 0) - wrong + (!headed(b, p) ? 0 : telling(b) ? 3 : 1);
  };

  const near = new Set<number>();
  for (;;) {
    const left = blocks.filter((b) => !at.has(b));
    const [next] = left
      .flatMap((b) => {
        const [one, other] = places.filter((p) => near.has(p.key.page) && free(b, p)).map((p) => ({ b, p, n: speaks(b, p) })).sort((x, y) => y.n - x.n);
        return one !== undefined && one.n >= ENOUGH && one.n !== other?.n ? [one] : [];
      })
      .sort((x, y) => y.n - x.n);
    if (next !== undefined) {
      at.set(next.b, next.p);
      for (const beside of [-1, 1]) near.add(next.p.key.page + beside);
      continue;
    }
    const [first, second] = book
      .filter((key) => !near.has(key.page))
      .map((key) => ({ page: key.page, n: left.reduce((n, b) => n + Math.max(0, ...places.filter((p) => p.key === key).map((p) => right(b, p).filter(inWords).length)), 0) }))
      .sort((x, y) => y.n - x.n);
    if (first === undefined || first.n < ENOUGH || first.n < 2 * (second?.n ?? 0)) break;
    near.add(first.page);
  }
  for (const b of blocks.filter((x) => !at.has(x))) {
    const beside = blocks.filter((x) => x.sheet === b.sheet || telling(b));
    const fits = [...new Set(beside.flatMap((x) => at.get(x)?.key ?? []))].flatMap((key) => {
      const like = exercisesLike(key.items, beside.filter((x) => (at.get(x)?.key ?? key) === key).map((x) => x.label))(b.label);
      return places.filter((p) => p.key === key && (like.includes(p.exercise) || headed(b, p)) && free(b, p) && numbers(b).every((n) => p.items.has(n)));
    });
    if (fits.length === 1) at.set(b, fits[0] as Place<K>);
  }
  return sheets.map((_, sheet) => {
    const mine = blocks.filter((b) => b.sheet === sheet);
    const keys = [...new Set(mine.flatMap((b) => at.get(b)?.key ?? []))].sort((a, b) => a.page - b.page);
    const under = (b: Block): ExtractedAnswer[] => b.answers.map((a) => ({ ...a, exercise: at.get(b)?.exercise ?? a.exercise }));
    return { placed: keys.map((key) => ({ key, answers: mine.filter((b) => at.get(b)?.key === key).flatMap(under) })), rest: mine.filter((b) => !at.has(b)).flatMap(under) };
  });
}
