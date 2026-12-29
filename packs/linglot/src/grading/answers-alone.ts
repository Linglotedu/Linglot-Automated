import { byKeyNumbers, editDistance, matchesKey, normalizeAnswer, normalizeLabel, type ExtractedAnswer, type KeyItem } from "../domain/scoring.js";
import { exercisesLike } from "./printed-key.js";

/** An exercise as it stands on a sheet, and an exercise of the book. */
type Block = { sheet: number; label: string; answers: ExtractedAnswer[] };
type Place<K> = { key: K; exercise: string; items: Map<string, KeyItem> };

/** So much is no chance: for a page that many answers in words, for an exercise beside it what `speaks` counts. */
const ENOUGH = 4;
/** A word of the key tells where an answer belongs when so few exercises of the book have it at that number. */
const RARE = 2;
/** So many more right answers decide between two exercises. */
const LEAD = 3;
const inWords = (a: ExtractedAnswer): boolean => /\p{L}{4}/u.test(a.answer);
const longWords = (s: string): string[] => normalizeAnswer(s).match(/\p{L}{4,}/gu) ?? [];
/** One word misspelt or in another form ("borowed", "borrow" for "borrowed"). */
const nearly = (a: string, b: string): boolean => {
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return (long.startsWith(short) && long.length - short.length <= 3) || (short.length >= 5 && editDistance(a, b) <= (long.length >= 8 ? 2 : 1));
};
/** "Listening 1" is on one page of a few, a bare "1" on every one. */
const telling = (b: Block): boolean => /\p{L}{3}/u.test(b.label);
/** "vocabulary" of "vocabulary 2". */
const headingOf = (exercise: string): string => exercise.split(" ").slice(0, -1).join(" ");

/**
 * Answers handed in without the pages of the book (typed, or written on a sheet of paper), each exercise under the page and the label of the
 * key it answers. The answers themselves tell it: a page is found by those in words that are its key's, or are wrong and still have its telling
 * word ("will not carry" for "won't be able to carry"): who gets most of it wrong is marked too. The other exercises are looked for there and
 * on the pages beside it, and one with little right goes by its heading or by what stands beside it. `named`: the pages somebody said the work
 * is from, looked at first. `rest` fits nowhere, or in more than one place.
 */
export function placeAnswers<K extends { page: number; items: readonly KeyItem[] }>(sheets: readonly (readonly ExtractedAnswer[])[], book: readonly K[], named: readonly number[] = []): { placed: { key: K; answers: ExtractedAnswer[] }[]; rest: ExtractedAnswer[] }[] {
  // The second "1" on a sheet was named "1 phần 2" (`distinctExercises`): it is headed "1" all the same.
  const blocks = sheets.flatMap((answers, sheet) =>
    [...new Set(answers.map((a) => a.exercise))].map((exercise): Block => ({ sheet, label: normalizeLabel(exercise).replace(/ phần \d+$/u, ""), answers: answers.filter((a) => a.exercise === exercise) })),
  );
  const places = book.flatMap((key) =>
    [...new Set(key.items.map((i) => i.exercise))].map((exercise): Place<K> => ({ key, exercise, items: new Map(key.items.filter((i) => i.exercise === exercise).map((i) => [normalizeLabel(i.item), i])) })),
  );
  const at = new Map<Block, Place<K>>();
  const numbers = (b: Block): string[] => b.answers.map((a) => normalizeLabel(a.item));
  /** Another exercise has these questions of it. The same one may stand on two sheets: it goes on there, or was sent once more. */
  const free = (b: Block, p: Place<K>): boolean => ![...at].some(([x, place]) => place === p && (x.sheet === b.sheet || x.label !== b.label) && numbers(x).some((n) => numbers(b).includes(n)));
  const words = new Map(places.map((p) => [p, new Map([...p.items].map(([n, i]) => [n, [...new Set(i.answers.flatMap(longWords))]]))]));
  const often = new Map<string, number>();
  for (const of of words.values()) for (const [n, list] of of) for (const w of list) often.set(`${n} ${w}`, (often.get(`${n} ${w}`) ?? 0) + 1);
  /** What an exercise has right by a place's key, and how many of its wrong answers have the telling word there all the same. */
  const under = (b: Block, p: Place<K>): ExtractedAnswer[] => byKeyNumbers([...p.items.values()], b.answers.map((a) => ({ ...a, exercise: p.exercise })));
  const compare = (b: Block, p: Place<K>): { right: ExtractedAnswer[]; close: number } => {
    const answers = under(b, p);
    const right = answers.filter((a) => a.answer.trim() !== "" && matchesKey(a.answer, p.items.get(normalizeLabel(a.item))?.answers ?? [], { strictSpelling: true }));
    const close = answers.filter((a) => {
      const n = normalizeLabel(a.item);
      const known = (words.get(p)?.get(n) ?? []).filter((w) => (often.get(`${n} ${w}`) ?? 0) <= RARE);
      return !right.includes(a) && known.length > 0 && longWords(a.answer).some((w) => known.some((k) => nearly(w, k)));
    });
    return { right, close: close.length };
  };
  const compared = new Map(blocks.map((b) => [b, new Map(places.map((p) => [p, compare(b, p)]))]));
  const facts = (b: Block, p: Place<K>): { right: ExtractedAnswer[]; close: number } => compared.get(b)?.get(p) ?? { right: [], close: 0 };
  const headed = (b: Block, p: Place<K>): boolean => p.exercise === b.label || p.exercise.startsWith(`${b.label} `);
  /** An answer in words that is right says much, one with the telling word something, a letter little; a wrong one speaks against it. */
  const speaks = (b: Block, p: Place<K>): number => {
    const { right, close } = facts(b, p);
    const wrong = under(b, p).filter((a) => a.answer.trim() !== "").length - right.length - close;
    return right.reduce((n, a) => n + (inWords(a) ? ENOUGH : 1), 0) + 2 * close - wrong + (!headed(b, p) ? 0 : telling(b) ? 3 : 1);
  };

  const near = new Set<number>(named);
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
      .map((key) => ({ page: key.page, n: left.reduce((n, b) => n + Math.max(0, ...places.filter((p) => p.key === key).map((p) => facts(b, p).right.filter(inWords).length + facts(b, p).close)), 0) }))
      .sort((x, y) => y.n - x.n);
    if (first === undefined || first.n < ENOUGH || first.n < 2 * (second?.n ?? 0)) break;
    near.add(first.page);
  }
  // By the heading; of several exercises that may be meant the one with clearly more right, or the one that goes with what stands on the same
  // sheet ("Grammar 2" there makes a bare "1" "Grammar 1"). Each one that is placed may leave a single place for the next.
  const fitOf = (b: Block): Place<K> | undefined => {
    const beside = blocks.filter((x) => x.sheet === b.sheet || telling(b));
    const fits = [...new Set(beside.flatMap((x) => at.get(x)?.key ?? []))].flatMap((key) => {
      const like = exercisesLike(key.items, beside.filter((x) => (at.get(x)?.key ?? key) === key).map((x) => x.label))(b.label);
      return places.filter((p) => p.key === key && (like.includes(p.exercise) || headed(b, p)) && free(b, p) && under(b, p).every((a) => p.items.has(normalizeLabel(a.item))));
    }).sort((x, y) => facts(b, y).right.length - facts(b, x).right.length);
    const [one, other] = fits;
    if (one !== undefined && (other === undefined || facts(b, one).right.length - facts(b, other).right.length >= LEAD)) return one;
    const kin = fits.filter((p) => [...at].some(([x, place]) => x.sheet === b.sheet && place.key === p.key && headingOf(place.exercise) === headingOf(p.exercise)));
    return kin.length === 1 ? kin[0] : undefined;
  };
  for (let more = true; more; ) {
    more = false;
    for (const b of blocks.filter((x) => !at.has(x))) {
      const fit = fitOf(b);
      if (fit === undefined) continue;
      at.set(b, fit);
      more = true;
    }
  }
  return sheets.map((_, sheet) => {
    const mine = blocks.filter((b) => b.sheet === sheet);
    const keys = [...new Set(mine.flatMap((b) => at.get(b)?.key ?? []))].sort((a, b) => a.page - b.page);
    const placed = (b: Block): ExtractedAnswer[] => { const p = at.get(b); return p === undefined ? b.answers : under(b, p); };
    return { placed: keys.map((key) => ({ key, answers: mine.filter((b) => at.get(b)?.key === key).flatMap(placed) })), rest: mine.filter((b) => !at.has(b)).flatMap(placed) };
  });
}
