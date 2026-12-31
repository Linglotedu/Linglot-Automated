/** A page of a workbook with the instructions of its exercises, one a line. */
export type BookPage = { page: number; tasks: string };
/** What a photo shows of a page: the number printed on it and the instructions of its exercises. */
export type SeenPage = { printed?: number | null | undefined; tasks: readonly string[] };

const wordsOf = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** The words that can tell pages apart. */
const tellingOf = (s: string): Set<string> => new Set(wordsOf(s).filter((w) => w.length >= 3));

/** Two copies of one printed instruction: the same words in the same places, as far as the shorter copy goes. */
function sameLine(a: string, b: string): boolean {
  const [x, y] = [wordsOf(a), wordsOf(b)];
  const n = Math.min(x.length, y.length);
  if (n < 3) return x.join(" ") === y.join(" ");
  return n >= Math.max(x.length, y.length) / 2 && x.slice(0, n).filter((w, i) => w === y[i]).length >= 0.85 * n;
}

/**
 * The page of a workbook a photo shows, by the instructions printed on it and its number. `sure` is undefined when two pages are worded
 * alike, too little can be seen, or the number says something else; `maybe` then has the likeliest ones, to be looked at. Without a number a
 * page is sure when it alone has every instruction seen (the photo may show only a part of it), or is far more alike than any other. A
 * word counts for more the fewer pages have it: "complete the sentences" is on most of them. `foreign`: of three instructions or more no page has
 * half, so it is a page of another book, like the Student's Book, whose "Grammar 2" is not this one's.
 */
export function whichPage(seen: SeenPage, book: readonly BookPage[], most = 5): { sure?: number; maybe: number[]; foreign?: true } {
  const pages = book.map((b) => ({ page: b.page, words: tellingOf(b.tasks), lines: b.tasks.split("\n") })).filter((b) => b.words.size > 0);
  const on = new Map<string, number>();
  for (const p of pages) for (const w of p.words) on.set(w, (on.get(w) ?? 0) + 1);
  const weight = (words: Iterable<string>): number => [...words].reduce((n, w) => n + Math.log((pages.length + 1) / ((on.get(w) ?? 0) + 0.5)), 0);
  const said = [...tellingOf(seen.tasks.join(" "))].filter((w) => on.has(w));
  const all = weight(said);
  /** How many of the instructions seen are on the page, each on a line of its own. */
  const onPage = (lines: string[]): number => {
    const left = [...lines];
    for (const t of seen.tasks) {
      const at = left.findIndex((l) => sameLine(t, l));
      if (at >= 0) left.splice(at, 1);
    }
    return lines.length - left.length;
  };
  const ranked = pages
    .map((p) => ({ page: p.page, like: (2 * weight(said.filter((w) => p.words.has(w)))) / (all + weight(p.words)), has: onPage(p.lines) }))
    .sort((a, b) => b.like - a.like);
  const [first, second] = ranked;
  if (first === undefined) return { maybe: [] };
  const only = (page: number): { sure: number; maybe: number[] } => ({ sure: page, maybe: [page] });
  const numbered = ranked.find((r) => r.page === seen.printed);
  if (numbered !== undefined && numbered.like >= 0.3 && numbered.like >= first.like - 0.15) return only(numbered.page);
  if (numbered === undefined && seen.tasks.length >= 2) {
    const [one, other] = ranked.filter((r) => r.has === seen.tasks.length);
    if (one !== undefined && other === undefined) return only(one.page);
    if (first.like >= 0.5 && first.like - (second?.like ?? 0) >= 0.2) return only(first.page);
  }
  const foreign = seen.tasks.length >= 3 && ranked.every((r) => 2 * r.has < seen.tasks.length);
  const near = ranked.filter((r) => r.like > 0 && r !== numbered).sort((a, b) => b.has - a.has).map((r) => r.page);
  return { maybe: [...(numbered === undefined ? [] : [numbered.page]), ...near].slice(0, most), ...(foreign ? { foreign } : {}) };
}
