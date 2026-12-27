import type { DrawnLine } from "../media/draw-document.js";
import { normalizeAnswer, normalizeLabel, type Box } from "../domain/scoring.js";

/**
 * Answers typed in an office or text file. Vinh drew these pages himself, so what stands where is known to the pixel, and so is every
 * letter: the model only says which answer belongs to which question. Its own places drift by up to a line on such a page, and an "I" drawn
 * on it is an "l" to the model (28/12/2026: ticks beside the wrong lines, and a right "i" marked wrong).
 */

type Word = { line: number; from: number; to: number; raw: string; plain: string };
/** One answer as the model read it, and where it saw it. */
type Seen = { item: string; answer: string; box?: Box | undefined };
/** What the file has for it. `answer`: the letters typed there, where they surely are this answer. */
export type Typed = { box: Box; answer?: string };
/** Words `from` to `to` (exclusive); none for a question left empty, whose number is the word before `from`. */
type Span = { from: number; to: number; cost: number; sure: boolean };

/** A word as the two sides are compared: letters that look the same when drawn are the same, and the signs around it do not count. */
const plainOf = (s: string): string => normalizeAnswer(s).replace(/^[("'[]+|[)"'\].,;:!?…]+$/gu, "").replace(/[l1|]/gu, "i").replace(/0/gu, "o");

/** "8.", "8)", "(8)", "5b.", or "a." where a line begins: what a question is called, in front of its answer or alone on its line. */
const NUMBER = /^\(?(\d{1,3}[a-z]?)[.):]?$/iu;
const LETTER = /^\(?([a-z])[.)]$/iu;
/** The parts of a piece of text without a space: a number typed right before the answer ("1.goes"), and the choices on both sides of a slash. */
const partsOf = (raw: string): string[] => {
  const m = /^(\(?\d{1,3}[a-z]?[.):])(\D.*)$/iu.exec(raw);
  return [...(m?.[1] === undefined ? [] : [m[1]]), ...(m?.[2] ?? raw).split(/(\/)/u)].filter((p) => p !== "");
};

function wordsOf(lines: readonly DrawnLine[]): Word[] {
  return lines.flatMap((l, line) => {
    const out: { from: number; to: number; raw: string }[] = [];
    let x = l.x;
    let open = false;
    for (const [text, width] of l.parts) {
      const last = out.at(-1);
      if (text.trim() === "") open = false;
      // A word whose letters differ in style comes in pieces.
      else if (open && last !== undefined) [last.raw, last.to] = [last.raw + text, x + width];
      else {
        out.push({ from: x, to: x + width, raw: text });
        open = true;
      }
      x += width;
    }
    return out.flatMap((w): Word[] => {
      const each = (w.to - w.from) / w.raw.length;
      let at = w.from;
      return partsOf(w.raw).map((raw) => ({ line, from: at, to: (at += each * raw.length), raw, plain: plainOf(raw) })).filter((p) => p.plain !== "");
    });
  });
}

/** How much of two texts is the same, letter by letter in order, as a share of the longer one (1: all of it). */
function alike(a: string, b: string): number {
  if (a === b) return 1;
  let row = new Array<number>(b.length + 1).fill(0);
  for (const ch of a) {
    const next = [0];
    for (let j = 1; j <= b.length; j++) next.push(b[j - 1] === ch ? (row[j - 1] ?? 0) + 1 : Math.max(row[j] ?? 0, next[j - 1] ?? 0));
    row = next;
  }
  return (row[b.length] ?? 0) / Math.max(1, a.length, b.length);
}

/** Less alike than this, it is another answer; a short one has to be the same, or its question's own. */
const LEAST_ALIKE = 0.8;
const SHORT = 4;
/** What leaving an answer unplaced costs: more than any place that fits, less than one that is out of order and has another number. */
const NOT_FOUND = 4;
const OUT_OF_ORDER = 3;
const KEPT = 12;

/**
 * Where these answers, in the order they were read, stand on a page of this size. Undefined for one that is not found, and as a whole when
 * most are not (a photo pasted into the file): that page is read as a photo is.
 */
export function placeTyped(lines: readonly DrawnLine[], seen: readonly Seen[], size: { width: number; height: number }): (Typed | undefined)[] | undefined {
  const words = wordsOf(lines);
  const starts = (i: number): boolean => words[i - 1]?.line !== words[i]?.line;
  const numbers = words.map((w, i) => {
    // "10" in the middle of a sentence is no question's number.
    const n = NUMBER.exec(w.raw)?.[1];
    return n !== undefined && (starts(i) || /[.):]$/u.test(w.raw)) ? n.toLowerCase() : starts(i) ? LETTER.exec(w.raw)?.[1]?.toLowerCase() : undefined;
  });
  /** The number of this question; "5b", the second gap of question 5, may stand under "5" or "b". */
  const isNumber = (i: number, item: string): boolean => {
    const [n, label] = [numbers[i], normalizeLabel(item)];
    return n !== undefined && (n === label || n === /^\d+(?=[a-z]$)/u.exec(label)?.[0] || n === /(?<=^\d+)[a-z]$/u.exec(label)?.[0]);
  };
  const ends = (to: number): boolean => words[to]?.line !== words[to - 1]?.line || numbers[to] !== undefined;
  const lineOf = (i: number): DrawnLine => lines[words[i]?.line ?? 0] as DrawnLine;

  const spansOf = ({ item, answer, box }: Seen): Span[] => {
    /** The model's height only tells two places apart that are as good as each other. */
    const far = (i: number): number => (box === undefined ? 0 : Math.min(2, Math.abs(lineOf(i).y + lineOf(i).h / 2 - (box.y + box.h / 2) * size.height) / (lineOf(i).h * 7)));
    const text = answer.split(/\s+/u).flatMap(partsOf).map(plainOf).filter((w) => w !== "");
    const whole = text.join(" ");
    const out: Span[] = [];
    words.forEach((_, i) => {
      if (isNumber(i, item)) {
        let to = i + 1;
        while (words[to]?.line === words[i]?.line && numbers[to] === undefined) to++;
        // Empty: its number and nothing behind it. Else what is typed behind its number, though it was read otherwise.
        const there = words.slice(i + 1, to).map((w) => w.plain).join(" ");
        const same = alike(there, whole);
        if (whole === "" ? there === "" : there !== "" && (same >= 0.5 || Math.max(there.length, whole.length) < SHORT)) out.push({ from: i + 1, to, cost: whole === "" ? far(i) : 1.5 + (1 - same) + far(i), sure: true });
      }
      if (whole === "") return;
      // A word left out or put in by the reader: it is the same place.
      for (const n of text.length < 3 ? [text.length] : [text.length, text.length + 1, text.length - 1]) {
        const there = words.slice(i, i + n).map((w) => w.plain).join(" ");
        const same = there === whole ? 1 : whole.length < SHORT || i + n > words.length ? 0 : alike(there, whole);
        if (same < LEAST_ALIKE) continue;
        let before = i - 1;
        while (before >= 0 && numbers[before] === undefined) before--;
        const number = isNumber(i - 1, item) ? 0 : isNumber(before, item) ? 0.5 : 2;
        out.push({ from: i, to: i + n, cost: (1 - same) * 8 + number + far(i), sure: same === 1 || (number === 0 && ends(i + n)) });
      }
    });
    return out.sort((a, b) => a.cost - b.cost).slice(0, KEPT);
  };

  // The cheapest way through all of them: people answer in order, so what stands before the answer read last is most likely another's.
  type Way = { cost: number; end: number; span?: Span | undefined; from?: Way };
  let ways: Way[] = [{ cost: 0, end: 0 }];
  for (const s of seen) {
    ways = [undefined, ...spansOf(s)].map((span) => {
      const on = ways.map((from): Way => ({ cost: from.cost + (span === undefined ? NOT_FOUND : span.cost + (span.from < from.end ? OUT_OF_ORDER : 0)), end: span?.to ?? from.end, span, from }));
      return on.reduce((best, w) => (w.cost < best.cost ? w : best));
    });
  }
  const found: (Span | undefined)[] = [];
  for (let w: Way | undefined = ways.reduce((best, x) => (x.cost < best.cost ? x : best)); w?.from !== undefined; w = w.from) found.unshift(w.span);
  const written = seen.flatMap((s, i) => (s.answer.trim() === "" ? [] : [found[i] !== undefined]));
  if (written.filter(Boolean).length < Math.max(1, written.length / 2)) return undefined;

  return found.map((span): Typed | undefined => {
    if (span === undefined) return undefined;
    const box = (l: DrawnLine, from: number, to: number): Box => ({ x: from / size.width, y: l.y / size.height, w: (to - from) / size.width, h: l.h / size.height });
    const part = words.slice(span.from, span.to);
    const last = part.at(-1);
    if (last === undefined) {
      // Left empty: the line behind its number is where the answer goes.
      const [l, x] = [lineOf(span.from - 1), (words[span.from - 1]?.to ?? 0) + lineOf(span.from - 1).h * 0.4];
      return { box: box(l, x, Math.min(size.width * 0.94, x + size.width * 0.35)) };
    }
    // Of an answer over two lines its end: a tick goes there.
    const first = part.find((w) => w.line === last.line) ?? last;
    return { box: box(lines[last.line] as DrawnLine, first.from, last.to), ...(span.sure ? { answer: part.map((w) => w.raw).join(" ").replace(/ ?\/ ?/gu, "/") } : {}) };
  });
}
