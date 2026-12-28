import type { Bi } from "../i18n/lang.js";

/** So many words two lines share before they are one line about several: shorter ones look alike by chance ("em ghi rồi ạ", "em gửi rồi ạ"). */
const SHARED = 5;

/** What is left open in these words: more “ or ( than ” or ) is above nought, more closing ones below. */
const open = (words: readonly string[]): number => [...words.join(" ")].reduce((n, c) => n + ("“(".includes(c) ? 1 : "”)".includes(c) ? -1 : 0), 0);

/** How many words the lines share at their beginning and at their end; undefined when they do not differ in one stretch, or say hardly anything in common. */
function frameOf(lines: readonly string[][]): { head: number; tail: number } | undefined {
  const [first = []] = lines;
  const least = Math.min(...lines.map((l) => l.length));
  let head = 0;
  while (head < least - 1 && lines.every((l) => l[head] === first[head])) head++;
  let tail = 0;
  while (tail < least - 1 - head && lines.every((l) => l.at(-1 - tail) === first.at(-1 - tail))) tail++;
  // A name in quotation marks or brackets stays whole: “B2.2. An” and “B2.2. Minh”.
  while (head > 0 && open(first.slice(0, head)) > 0) head--;
  while (tail > 0 && open(first.slice(first.length - tail)) < 0) tail--;
  return head + tail >= SHARED ? { head, tail } : undefined;
}

const listed = (parts: readonly string[], and: string): string => (parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} ${and} ${parts.at(-1) ?? ""}`);

function joined(lines: readonly string[], and: string): string {
  const words = lines.map((l) => l.split(" "));
  const f = lines.length < 2 ? undefined : frameOf(words);
  if (f === undefined) return lines.join("\n");
  const [first = []] = words;
  const middle = listed(words.map((w) => w.slice(f.head, w.length - f.tail).join(" ")), and);
  return [...first.slice(0, f.head), middle, ...first.slice(first.length - f.tail)].join(" ");
}

/**
 * Sentences that say the same of several become one ("Em gửi bài của An nhé?", "Em gửi bài của Minh nhé?" → "Em gửi bài của An và Minh nhé?"): those
 * that differ in one stretch only. The others stay as they are; the order is that of the first of each.
 */
export function inOne(list: readonly Bi[]): Bi[] {
  const groups: Bi[][] = [];
  for (const x of list) {
    if (list.some((y) => y !== x && y.vi === x.vi && list.indexOf(y) < list.indexOf(x))) continue;
    const g = x.vi.includes("\n") ? undefined : groups.find((all) => !all.some((y) => y.vi.includes("\n")) && frameOf([...all, x].map((y) => y.vi.split(" "))) !== undefined);
    if (g) g.push(x);
    else groups.push([x]);
  }
  return groups.map((g) => ({ vi: joined(g.map((x) => x.vi), "và"), en: joined([...new Set(g.map((x) => x.en))], "and") }));
}
