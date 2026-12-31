/**
 * Where on the picture of a page the student wrote, and the places read for the answers put right by it. The model that reads a page tells
 * the words and how far each line of them reaches, but how high it stands is now and then off by a line, for a whole exercise at once: the
 * right sentence is crossed out for the wrong one above it. The program sees the writing itself: on a page of the book everything that is not
 * print on its clean picture (`flatten.ts`), on other paper everything that is no ruled line. And where the book's places are kept
 * (`places.ts`), it knows whose line is whose.
 */
import { wordsOf, type Box } from "../domain/scoring.js";
import { breath, coloursOf, lay, placeOn, shotOf, walk } from "./flatten.js";
import { inkOf } from "./level.js";
import type { Question } from "./places.js";
import type { Grey } from "./spots.js";
import { bitmapWork } from "./turn.js";

/** From a place of the book's page to the same place on the picture, both in shares. */
type Carry = (x: number, y: number) => readonly [number, number];
/** The pen on a picture, in small squares: 1 where there is some. `carry`: only for a page of the book. */
export type Writing = { w: number; h: number; on: Uint8Array; carry?: Carry };

/** The side of a square, in pixels of the grey copy. */
const CELL = 3;
/** As dark as a pen on the evened copy, where paper is 150. */
const PEN = 112;
/** Print is what is this much darker on the clean page than the paper around it: a grey box under the writing is none, nor is its grain. */
const PRINT = 0.18;
/** Squares of the clean page this dark on the whole are a photo printed in the book, where a pen is not told from the picture. */
const [PHOTO, TILE] = [150, 24];
/** The paper goes on beyond the book's picture by about this share of it; what is further off is the page beside it, or the table. */
const EDGE = 0.07;

/** Marks what is print in the clean picture, a little fatter than it is there: the two never lie on each other to the pixel. */
async function printOn(path: string, clean: string): Promise<{ grey: Grey; print: Uint8Array; carry: Carry | undefined } | undefined> {
  const shot = await shotOf(path);
  await breath();
  const laid = await lay(shot, clean);
  if (laid === undefined) return undefined;
  const { grey } = shot;
  const { page } = laid;
  const ink = inkOf(page);
  const photo = photosOn(page);
  const print = new Uint8Array(grey.w * grey.h).fill(1);
  walk(laid.back, laid.net, page, { x0: -EDGE * page.w, y0: -EDGE * page.h, w: Math.round(page.w * (1 + 2 * EDGE)), h: Math.round(page.h * (1 + 2 * EDGE)), k: 1 }, (_, x, y) => {
    const [u, v] = [Math.floor(x), Math.floor(y)];
    for (let b = Math.max(0, v - 1); b <= Math.min(grey.h - 1, v + 1); b++) for (let a = Math.max(0, u - 1); a <= Math.min(grey.w - 1, u + 1); a++) print[b * grey.w + a] = 0;
  });
  const k = 1.25;
  walk(laid.back, laid.net, page, { x0: 0, y0: 0, w: Math.round(page.w * k), h: Math.round(page.h * k), k }, (i, x, y) => {
    const w = Math.round(page.w * k);
    const on = Math.min(page.h - 1, Math.floor((Math.floor(i / w) + 0.5) / k)) * page.w + Math.min(page.w - 1, Math.floor(((i % w) + 0.5) / k));
    if (ink[on]! < PRINT && photo[on] === 0) return;
    const [u, v] = [Math.floor(x), Math.floor(y)];
    for (let b = Math.max(0, v - 2); b <= Math.min(grey.h - 1, v + 2); b++) for (let a = Math.max(0, u - 2); a <= Math.min(grey.w - 1, u + 2); a++) print[b * grey.w + a] = 1;
  });
  const carry: Carry = (x, y) => placeOn(laid, shot, x, y);
  // Only a page that lies straight: on a photo from the side or upside down a line of the book is no line of the picture.
  const [[x0, y0], [x1, y1], [x2, y2]] = [carry(0, 0), carry(1, 0), carry(0, 1)];
  const straight = x1 - x0 > 0.3 && y2 - y0 > 0.3 && Math.abs(y1 - y0) < 0.02 && Math.abs(x2 - x0) < 0.02;
  return { grey, print, carry: straight ? carry : undefined };
}

/** The photos printed on a page of the book. */
function photosOn({ w, h, px }: Grey): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y0 = 0; y0 < h; y0 += TILE) {
    for (let x0 = 0; x0 < w; x0 += TILE) {
      const [x1, y1] = [Math.min(w, x0 + TILE), Math.min(h, y0 + TILE)];
      let dark = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (px[y * w + x]! < PHOTO) dark++;
      if (dark < 0.5 * (x1 - x0) * (y1 - y0)) continue;
      for (let y = Math.max(0, y0 - TILE / 2); y < Math.min(h, y1 + TILE / 2); y++) out.fill(1, y * w + Math.max(0, x0 - TILE / 2), y * w + Math.min(w, x1 + TILE / 2));
    }
  }
  return out;
}

/** The ruled lines of paper that is no page of the book: ink that goes on and on across it, and what is up and down as straight. */
function rulesOn({ w, h, px }: Grey): Uint8Array {
  const out = new Uint8Array(w * h);
  const LONG = 40;
  const dark = (x: number, y: number): number => (x >= 0 && y >= 0 && x < w && y < h && px[y * w + x]! < 140 ? 1 : 0);
  const along = (across: boolean): void => {
    const [n, m] = across ? [h, w] : [w, h];
    for (let r = 0; r < n; r++) {
      const at = (t: number): number => (across ? Math.max(dark(t, r - 1), dark(t, r), dark(t, r + 1)) : Math.max(dark(r - 1, t), dark(r, t), dark(r + 1, t)));
      let sum = 0;
      for (let t = -LONG; t < m; t++) {
        sum += (t + LONG < m ? at(t + LONG) : 0) - (t - LONG - 1 >= 0 ? at(t - LONG - 1) : 0);
        if (t >= 0 && sum > 0.7 * (2 * LONG + 1)) out[across ? r * w + t : t * w + r] = 1;
      }
    }
  };
  along(true);
  along(false);
  return out;
}

/** What the student wrote on this picture. `clean`: the page of the book it is, as it was printed. */
async function writingOnNow(path: string, clean?: string): Promise<Writing | undefined> {
  const got = clean === undefined ? await shotOf(path).then(({ grey }) => ({ grey, print: rulesOn(grey), carry: undefined })) : await printOn(path, clean);
  if (got === undefined) return undefined;
  const { grey, print, carry } = got;
  const [w, h] = [Math.ceil(grey.w / CELL), Math.ceil(grey.h / CELL)];
  const n = new Uint8Array(w * h);
  await breath();
  // A yellow pen is hardly darker than paper in grey.
  const colour = (await coloursOf(path)).px;
  for (let y = 0; y < grey.h; y++) for (let x = 0; x < grey.w; x++) if (print[y * grey.w + x] === 0 && Math.min(grey.px[y * grey.w + x]!, colour[y * grey.w + x]!) < PEN) n[Math.floor(y / CELL) * w + Math.floor(x / CELL)]!++;
  return { w, h, on: n.map((v) => (v >= 2 ? 1 : 0)), ...(carry === undefined ? {} : { carry }) };
}
export const writingOn = bitmapWork(writingOnNow);

/** One place that was read, and how many letters stand there: none on a line left empty. */
export type Read = { box: Box; letters: number };

/** As far as a place is off at most, up or down and sideways (shares of the page). */
const [REACH, ASIDE] = [0.075, 0.15];
/** By how much of the distance between two of them they may be nearer to each other than read, or further apart. */
const [CLOSER, WIDER] = [0.4, 0.6];
/** How far to the left and right one that stands on nothing is looked for. */
const BESIDE = 0.12;
/** So many letters are a line of writing, not a ring around a printed word. */
const SENTENCE = 12;
/** What a place must gain on the whole before those of its exercise are moved: what stands well enough stays where it is. */
const WORTH = 0.12;

/** How much of the writing is where, asked for quickly and often. Columns and heights in squares. */
function inkSums({ w, h, on }: Writing): { covered: (x0: number, x1: number, y0: number, y1: number) => number; atIt: (x0: number, x1: number, y0: number, y1: number) => number; inkIn: (x0: number, x1: number, y0: number, y1: number) => number } {
  // Per column of squares, how much writing there is above each row.
  const above = new Int32Array(w * (h + 1));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) above[(y + 1) * w + x] = above[y * w + x]! + on[y * w + x]!;
  const clampY = (y: number): number => Math.min(h, Math.max(0, Math.round(y)));
  return {
    /** The share of these columns with writing in them between two heights. */
    covered: (x0, x1, y0, y1) => {
      const [a, b] = [Math.max(0, Math.round(x0)), Math.min(w, Math.max(Math.round(x0) + 1, Math.round(x1)))];
      const [p, q] = [clampY(y0) * w, clampY(y1) * w];
      let n = 0;
      for (let x = a; x < b; x++) if (above[q + x]! > above[p + x]!) n++;
      return b > a ? n / (b - a) : 0;
    },
    /** How much of the writing around that height is right at it, not on the line above or below. */
    atIt: (x0, x1, y0, y1) => {
      const [a, b, more] = [Math.max(0, Math.round(x0)), Math.min(w, Math.round(x1) + 1), (y1 - y0) / 2];
      const [p, q, r, s] = [clampY(y0 - more) * w, clampY(y0) * w, clampY(y1) * w, clampY(y1 + more) * w];
      let [on, all] = [0, 0];
      for (let x = a; x < b; x++) [on, all] = [on + above[r + x]! - above[q + x]!, all + above[s + x]! - above[p + x]!];
      return all === 0 ? 0 : on / all;
    },
    inkIn: (x0, x1, y0, y1) => {
      let sum = 0;
      for (let x = Math.max(0, Math.round(x0)); x < Math.min(w, Math.round(x1)); x++) sum += above[clampY(y1) * w + x]! - above[clampY(y0) * w + x]!;
      return sum;
    },
  };
}

/**
 * The places of one exercise, in its order, moved onto the writing. Each may be off by its own, but what is off is off together: a place that
 * moves otherwise than the one before it costs something, and so does moving at all.
 */
export function onThePen(page: Writing, reads: readonly Read[]): Box[] {
  const { w, h } = page;
  const asRead = reads.map((r) => r.box);
  if (reads.every((r) => r.letters === 0)) return asRead;
  const middle = (all: number[]): number => all.sort((a, b) => a - b)[all.length >> 1] ?? Infinity;
  // As high as the places, or as far as they are apart where they stand closer than that.
  const steps = reads.slice(1).map((r, i) => (r.box.y + r.box.h / 2 - reads[i]!.box.y - reads[i]!.box.h / 2) * h);
  const between = middle(steps.filter((v) => v > 0.006 * h));
  const line = Math.min(0.03 * h, Math.max(0.007 * h, Math.min(middle(reads.map((r) => r.box.h * h)), between)));
  const { covered, atIt, inkIn } = inkSums(page);
  /** A place that was moved, set on the middle of what stands there: what is crossed out is crossed out through the middle. Two lines of writing stay two. */
  const centred = ({ box, letters }: Read): Box => {
    const [x0, x1, top, high] = [box.x * w, (box.x + box.w) * w, box.y * h, box.h * h];
    if (high > 1.5 * line && high < 1.2 * between) return box;
    if (high >= 1.2 * between || letters >= SENTENCE) {
      // It may take in some of the next line: its own is where the small letters stand closest, half a line high.
      const core = line / 2;
      let [most, at] = [0, top];
      for (let y = top - core; y <= top + high - core; y++) {
        const ink = inkIn(x0, x1, y, y + core);
        if (ink > most) [most, at] = [ink, y];
      }
      return most === 0 ? box : { ...box, y: (at - core / 2) / h, h: line / h };
    }
    // A word, a letter, or the ring around a printed one: the middle of its ink.
    let [sum, all] = [0, 0];
    for (let y = Math.round(top - line / 8); y < top + high + line / 8; y++) {
      const ink = inkIn(x0, x1, y, y + 1);
      [sum, all] = [sum + ink * (y + 0.5), all + ink];
    }
    return all === 0 ? box : { ...box, y: (sum / all - high / 2) / h };
  };
  const far = Math.round(REACH * h);
  const offs = Array.from({ length: 2 * far + 1 }, (_, i) => i - far);
  let best: { score: number; dx: number; ys: number[] } | undefined;
  let stay = 0;
  for (let dx = -2 * Math.round((ASIDE * w) / 2); dx <= ASIDE * w; dx += 2) {
    const fits = reads.map(({ box, letters }) => {
      const [x0, mid] = [box.x * w + dx, (box.y + box.h / 2) * h];
      // The place of a single letter is now and then read as wide as the line it stands on.
      const most = Math.max(1.5, letters) * line;
      const x1 = x0 + (letters > 0 && box.w * w > 2 * most ? most : box.w * w);
      // Two lines of writing count as they are; a place read too high for its one line counts as that line.
      const high = box.h * h > 1.8 * line ? box.h * h : Math.min(line, box.h * h);
      return offs.map((d) => {
        const [y0, y1] = [mid + d - high / 2, mid + d + high / 2];
        const own = covered(x0, x1, y0, y1);
        if (letters === 0) return -0.5 * own;
        const beyond = covered(x1 + 3, x1 + 3 + Math.min(20, 0.5 * (x1 - x0)), y0, y1);
        const off = Math.abs(d) / line;
        return (Math.min(own, 0.85) / 0.85) * (0.6 + 0.4 * atIt(x0, x1, y0, y1)) - 0.3 * beyond - 0.04 * off;
      });
    });
    if (dx === 0) stay = fits.reduce((s, f) => s + f[far]!, 0);
    // The best way through: what each place gains, less what it costs to move apart from the one before.
    let sums = fits[0]!;
    const from: Int16Array[] = [];
    for (const [n, fit] of fits.slice(1).entries()) {
      const back = new Int16Array(offs.length);
      // One below the other stays below it, about as far as it was read.
      const step = steps[n]!;
      const [near, wide] = step > 0.006 * h ? [CLOSER * step, WIDER * step] : [Infinity, Infinity];
      const next = fit.map((v, i) => {
        let [top, at] = [-Infinity, i];
        for (let j = Math.max(0, Math.ceil(i - wide)); j <= Math.min(offs.length - 1, i + near); j++) {
          const s = sums[j]! - (0.2 * Math.abs(i - j)) / line;
          if (s > top) [top, at] = [s, j];
        }
        back[i] = at;
        return top + v;
      });
      sums = next;
      from.push(back);
    }
    const score = Math.max(...sums) - (3 * reads.length * Math.abs(dx)) / w;
    if (best !== undefined && score <= best.score) continue;
    let at = sums.indexOf(Math.max(...sums));
    const ys = [offs[at]!];
    for (const back of from.reverse()) ys.unshift(offs[(at = back[at]!)]!);
    best = { score, dx, ys };
  }
  const worth = best !== undefined && best.score - stay >= WORTH * reads.length && Math.max(Math.abs(best.dx), ...best.ys.map(Math.abs)) > line / 2;
  const now = !worth ? asRead : asRead.map((box, i) => ({ ...box, x: Math.min(1 - box.w, Math.max(0, box.x + best!.dx / w)), y: Math.min(1 - box.h, Math.max(0, box.y + best!.ys[i]! / h)) }));
  // One that still stands on nothing while the others do not, with writing on its line that is nobody's: that is it.
  const onIt = now.map((b, i) => (reads[i]!.letters === 0 ? 1 : covered(b.x * w, (b.x + b.w) * w, (b.y + b.h / 2) * h - line / 2, (b.y + b.h / 2) * h + line / 2)));
  const known = onIt.filter((v) => v > 0.4).length >= 0.6 * onIt.length;
  return now.map((box, i) => {
    const [x0, x1, mid] = [box.x * w, (box.x + box.w) * w, (box.y + box.h / 2) * h];
    if (!known || onIt[i]! > 0.2) return worth && reads[i]!.letters > 0 ? centred({ box, letters: reads[i]!.letters }) : box;
    const others = now.filter((o, j) => j !== i && Math.abs((o.y + o.h / 2) * h - mid) < (o.h * h + line) / 2);
    const free = (x: number): boolean => x >= 0 && x < w && !others.some((o) => x >= o.x * w - 2 && x <= (o.x + o.w) * w + 2) && covered(x, x + 1, mid - line * 0.6, mid + line * 0.6) > 0;
    let at: { x0: number; x1: number; far: number } | undefined;
    for (let x = Math.max(0, Math.round(x0 - BESIDE * w)); x <= x1 + BESIDE * w; x++) {
      if (!free(x)) continue;
      const from = x;
      let to = x;
      for (let gap = 0; gap <= line && x < w; x++) [to, gap] = free(x) ? [x, 0] : [to, gap + 1];
      const far = Math.abs((from + to - x0 - x1) / 2);
      if (to - from > 0.4 * (x1 - x0) && to - from < 2.5 * (x1 - x0) && (at === undefined || far < at.far)) at = { x0: from, x1: to + 1, far };
    }
    return at === undefined ? box : { ...box, x: at.x0 / w, w: (at.x1 - at.x0) / w };
  });
}

/** A question of the book on this picture: its printed lines and words (`line`: which of them), the lines to write on, how far down it goes, and the part of the page its exercise has. */
export type Stand = { lines: Box[]; gaps: { x: number; y: number; w: number }[]; end: number; words: { text: string; line: number; box: Box }[]; within: Box };

/** The question's places on the picture; undefined when the picture is no page of the book. */
export function standOn({ carry }: Pick<Writing, "carry">, q: Question | undefined, within: readonly [number, number, number, number] = [0, 0, 1, 1]): Stand | undefined {
  if (carry === undefined || q === undefined) return undefined;
  const box = (x0: number, y0: number, x1: number, y1: number): Box => {
    const [[a, b], [c, d]] = [carry(x0, y0), carry(x1, y1)];
    return { x: a, y: b, w: c - a, h: d - b };
  };
  const lines = q.lines.map((l) => box(...l));
  const at = q.lines[0]?.[0] ?? q.gaps[0]?.[0] ?? 0;
  return {
    lines,
    gaps: q.gaps.map(([x0, y, x1]) => box(x0, y, x1, y)),
    end: carry(at, q.end)[1],
    within: box(...within),
    words: q.words.flatMap(([text, x0, x1, n]) => { const l = q.lines[n]; return l === undefined ? [] : [{ text, line: n, box: box(x0, l[1], x1, l[3]) }]; }),
  };
}

/** The place of a question that is alone in its exercise, where the book's places say no more than which part of the page that is. */
export const standIn = ({ carry }: Pick<Writing, "carry">, part: readonly [number, number, number, number] | undefined): Stand | undefined => {
  if (carry === undefined || part === undefined) return undefined;
  const [[a, b], [c, d]] = [carry(part[0], part[1]), carry(part[2], part[3])];
  return { lines: [], gaps: [], words: [], end: d, within: { x: a, y: b, w: c - a, h: d - b } };
};

/**
 * How much of these words, printed one after the other in a question, has a ring, a line or colour on it (0 to 1); undefined where they are not
 * printed there. The pen itself says what was chosen: a line under one row of print was read as the choice of the row below it.
 */
export function inkAt(page: Writing, s: Stand, says: string): number | undefined {
  const said = wordsOf(says), print = s.words.flatMap((p) => wordsOf(p.text).map((text) => ({ text, box: p.box })));
  const { covered } = inkSums(page);
  const found = print.flatMap((_, i) => (said.length > 0 && said.every((x, n) => print[i + n]?.text === x) ? [print.slice(i, i + said.length)] : []));
  const each = found.map((all) => all.reduce((n, { box: b }) => n + covered(b.x * page.w, (b.x + b.w) * page.w, (b.y - 0.65 * b.h) * page.h, (b.y + 1.7 * b.h) * page.h), 0) / all.length);
  return each.length === 0 ? undefined : Math.max(...each);
}

/** Most of an exercise's answers stand at their own questions, or its places are left as they were read. */
const OWN = 0.6;
/** An answer read this many lines away from its question, elsewhere in its exercise and on writing, was written there. */
const ELSEWHERE = 3;
/** From one line of print to the next, in heights of a line. */
const PITCH = 1.32;

/**
 * The places of one exercise whose questions the book knows (`stand`): each on its own question's lines, on the one that has the writing. A choice
 * that is ringed or underlined is the printed word itself with its ring; what was left empty is the line to write on. Undefined where it stays as it was
 * read: for a question that is not known, one with no writing at it (it went to the margin), and all of them where most answers do not stand at
 * their questions: a crossword, speech bubbles.
 */
export function onOwnLines(page: Writing, reads: readonly { box: Box | undefined; says: string; stand: Stand | undefined }[]): (Box | undefined)[] {
  const { w, h } = page;
  const none = reads.map(() => undefined);
  const heights = reads.flatMap((r) => r.stand?.lines.map((l) => l.h) ?? []).sort((a, b) => a - b);
  const line = heights[heights.length >> 1] ?? 0.011;
  const { covered, atIt, inkIn } = inkSums(page);
  const over = (b: Pick<Box, "x" | "w">, y0: number, y1: number): number => covered(b.x * w, (b.x + b.w) * w, y0 * h, y1 * h);

  /** How far the ink goes on from a column, to the left or the right, between two heights: `most` lines at most, over gaps as small as within a word. */
  const along = (from: number, step: 1 | -1, y0: number, y1: number, most: number): number => {
    let last = from;
    for (let x = from, gap = 0; Math.abs(x - from) < most * line * h && gap < 0.25 * line * h; x += step) [last, gap] = covered(x, x + 1, y0 * h, y1 * h) > 0 ? [x, 0] : [last, gap + 1];
    return last;
  };

  /** The printed words that were chosen: what was read stands among them, with a ring or a line on it. */
  const chosen = (says: string, s: Stand, near: Box | undefined): Box | undefined => {
    const said = wordsOf(says);
    if (/[,;]/u.test(says)) {
      // Two of them ringed: from the first to the last, where they stand on one line.
      const each = says.split(/[,;]/u).flatMap((part) => chosen(part, s, undefined) ?? []);
      const [one, ...more] = each;
      if (one !== undefined && more.length > 0) {
        const row = [one, ...more.filter((b) => Math.abs(b.y - one.y) < line / 2)];
        const x = Math.min(...row.map((b) => b.x));
        return { ...one, x, w: Math.max(...row.map((b) => b.x + b.w)) - x };
      }
    }
    const print = s.words.flatMap((p) => wordsOf(p.text).map((text) => ({ ...p, text })));
    const found = print.flatMap((_, i) => {
      if (said.length === 0 || !said.every((x, n) => print[i + n]?.text === x)) return [];
      const all = print.slice(i, i + said.length);
      // Over the end of a line the longer part counts.
      const rows = [...new Set(all.map((p) => p.line))].map((n) => all.filter((p) => p.line === n).map((p) => p.box));
      const row = rows.sort((a, b) => b.length - a.length)[0]!;
      const [x, end] = [Math.min(...row.map((b) => b.x)), Math.max(...row.map((b) => b.x + b.w))];
      const box = { x, y: row[0]!.y, w: end - x, h: row[0]!.h };
      const drawn = over(box, box.y - 0.65 * line, box.y + box.h + 0.7 * line);
      // Where there is a line to write on, the word may stand there and in the print by chance; elsewhere it can only have been chosen. Of a
      // highlighter little is seen beside the letters, but nowhere else on the line is any.
      const alone = drawn > 0.04 && s.words.every((p) => all.some((x) => x.box === p.box) || over(p.box, p.box.y - 0.65 * line, p.box.y + p.box.h + 0.7 * line) < 0.02);
      return drawn < (s.gaps.length > 0 ? 0.5 : alone ? 0.04 : 0.15) ? [] : [{ box, cost: Math.abs(x + box.w / 2 - (near === undefined ? x : near.x + near.w / 2)) - drawn }];
    });
    const box = found.sort((a, b) => a.cost - b.cost)[0]?.box;
    if (box === undefined) return undefined;
    // A ring goes a little further than its word on both sides, and what is written beside the answer begins behind it.
    const [top, low] = [box.y - 0.45 * line, box.y + box.h + 0.55 * line];
    const [a, b] = [along(Math.round(box.x * w), -1, top, low, 1.6), along(Math.round((box.x + box.w) * w), 1, top, low, 1.6)];
    const [x, end] = [Math.min(box.x, a / w), Math.max(box.x + box.w, (b + 1) / w)];
    return { ...box, x, w: end - x };
  };

  /** The middles of the lines an answer to this question can stand on: those to write on, the printed ones, and the empty ones below. */
  const rowsOf = (s: Stand): { y: number; gap: boolean; x: number; w: number }[] => {
    const wide = { x: Math.min(...s.lines.map((l) => l.x), ...s.gaps.map((g) => g.x)), end: Math.max(...s.lines.map((l) => l.x + l.w), ...s.gaps.map((g) => g.x + g.w)) };
    const all = [...s.gaps.map((g) => ({ y: g.y - 0.45 * line, gap: true, x: g.x, w: g.w })), ...s.lines.map((l) => ({ y: l.y + l.h / 2, gap: false, x: wide.x, w: wide.end - wide.x }))];
    if (all.length === 0) {
      // Only its part of the page is known: any line of it.
      for (let y = s.within.y + line / 2; y < s.within.y + s.within.h; y += line / 2) all.push({ y, gap: false, x: s.within.x, w: s.within.w });
      return all;
    }
    for (let y = Math.max(...all.map((r) => r.y)) + PITCH * line; y + line / 2 <= s.end; y += PITCH * line) all.push({ y, gap: false, x: wide.x, w: wide.end - wide.x });
    return all;
  };

  /** On its own ink, at most a third of a line away: a hand writes a little above the line, or below. */
  const settled = (b: Box, y: number, few: boolean): Box => {
    const high = Math.min(b.h, 1.5 * line);
    let [sum, all] = [0, 0];
    for (let r = Math.round((y - 0.6 * line) * h); r < (y + 0.6 * line) * h; r++) {
      const ink = inkIn(b.x * w, (b.x + b.w) * w, r, r + 1);
      [sum, all] = [sum + ink * (r + 0.5), all + ink];
    }
    const mid = all === 0 ? y : Math.min(y + line / 3, Math.max(y - line / 3, sum / all / h));
    // As wide as what is written there: a place read with air around it, or beside its digit and half on it.
    const [y0, y1] = [mid - 0.6 * line, mid + 0.6 * line];
    const inked = Array.from({ length: Math.max(0, Math.round((b.x + b.w) * w) - Math.round(b.x * w)) }, (_, i) => Math.round(b.x * w) + i).filter((x) => covered(x, x + 1, y0 * h, y1 * h) > 0);
    const [first, last] = [inked[0], inked.at(-1)];
    if (first === undefined || last === undefined) return { ...b, y: mid - high / 2, h: high };
    const [from, to] = [along(first, -1, y0, y1, 1) / w, (along(last, 1, y0, y1, 1) + 1) / w];
    return { ...(to - from > 0.35 * b.w || few ? { x: from, w: to - from } : { x: b.x, w: b.w }), y: mid - high / 2, h: high };
  };

  /** The line to write on has writing on it: the answer is not somewhere else. */
  const filled = (s: Stand): boolean => s.gaps.some((g) => over(g, g.y - line, g.y) >= 0.6);
  /** Another question's own line, with its answer on it: what was read there was not written there. */
  const taken = (b: Box, by: Stand): boolean => reads.some((r) => r.stand !== undefined && r.stand !== by && r.says.trim() !== "" && rowsOf(r.stand).some((q) => Math.abs(q.y - b.y - b.h / 2) < 0.6 * line && b.x + b.w > q.x && b.x < q.x + q.w));

  const written = ({ box, says, stand: s }: (typeof reads)[number]): Box | undefined => {
    if (s === undefined || says.trim() === "") return undefined;
    const word = chosen(says, s, box);
    if (word !== undefined) return word;
    // Nothing better is known of a question that is alone in its exercise than the place on writing where it was read.
    if (s.lines.length + s.gaps.length === 0 && box !== undefined && over(box, box.y, box.y + box.h) > 0.3) return undefined;
    const rows = rowsOf(s);
    if (rows.length === 0) return undefined;
    const letters = says.replace(/\s/gu, "").length;
    const [top, low] = [Math.min(...rows.map((r) => r.y)) - line, Math.max(...rows.map((r) => r.y)) + line];
    const inside = (b: Box): boolean => b.x + b.w / 2 > s.within.x && b.x + b.w / 2 < s.within.x + s.within.w && b.y + b.h / 2 > s.within.y && b.y + b.h / 2 < s.within.y + s.within.h;
    if (box !== undefined && inside(box) && Math.max(top - box.y - box.h / 2, box.y + box.h / 2 - low) > ELSEWHERE * PITCH * line && over(box, box.y, box.y + box.h) > 0.5 && !taken(box, s) && !filled(s)) return undefined;
    const inkOn = (b: Pick<Box, "x" | "w">, y0: number, y1: number): number => inkIn(b.x * w, (b.x + b.w) * w, y0 * h, y1 * h);
    // An answer over several lines is right anywhere within its question; one line of writing read as two is not one.
    if (box !== undefined && box.h > 1.8 * line && low - top > 2.4 * line && over(box, box.y, box.y + box.h) > 0.3 && Math.max(...rows.map((r) => inkOn(box, r.y - 0.65 * line, r.y + 0.65 * line))) < 0.6 * inkOn(box, box.y, box.y + box.h)) return { ...box, y: Math.max(top, Math.min(box.y, low - box.h)) };
    const mid = box === undefined ? undefined : box.y + box.h / 2;
    const on = box === undefined ? [] : rows.map((r) => {
      const b = { x: box.x, w: Math.min(box.w, Math.max(1.5, letters) * 1.3 * line) };
      const own = over(b, r.y - 0.55 * line, r.y + 0.55 * line);
      return { r, own, worth: own * (0.6 + 0.4 * atIt(b.x * w, (b.x + b.w) * w, (r.y - 0.55 * line) * h, (r.y + 0.55 * line) * h)) - (0.02 * Math.abs(r.y - mid!)) / line };
    }).filter((x) => x.own >= (letters < 4 ? 0.05 : 0.2)).sort((a, b) => b.worth - a.worth);
    // On the line there is to write on; on the printed one only where nothing is written there.
    const there = on.find((x) => x.r.gap) ?? on[0];
    if (box !== undefined && there !== undefined) return settled(box, there.r.y, letters < 4);
    // Not where it was said to be: the writing on one of these lines, the longest there is that can be so many letters.
    let best: { x: number; w: number; y: number; ink: number } | undefined;
    for (const r of rows) {
      const [a, b] = [Math.round(Math.max(s.within.x, r.x - 0.02) * w), Math.round(Math.min(s.within.x + s.within.w, r.x + r.w + 0.12) * w)];
      const pen = (x: number): boolean => covered(x, x + 1, (r.y - 0.55 * line) * h, (r.y + 0.55 * line) * h) > 0;
      for (let x = a; x < b; x++) {
        if (!pen(x)) continue;
        const from = x;
        let to = x;
        for (let gap = 0; gap <= 1.2 * line * h && x < b; x++) [to, gap] = pen(x) ? [x, 0] : [to, gap + 1];
        const ink = inkIn(from, to + 1, (r.y - 0.55 * line) * h, (r.y + 0.55 * line) * h) * (r.gap ? 1.5 : 1);
        if (to + 1 - from >= Math.max(0.4, 0.3 * letters) * line * h && (best === undefined || ink > best.ink)) best = { x: from / w, w: (to + 1 - from) / w, y: r.y, ink };
      }
    }
    return best === undefined ? undefined : settled({ x: best.x, y: 0, w: best.w, h: line }, best.y, false);
  };

  const own = reads.map(written);
  const answered = reads.filter((r) => r.stand !== undefined && r.says.trim() !== "").length;
  if (answered === 0 || own.filter((b) => b !== undefined).length < OWN * answered) return none;
  return reads.map((r, i) => {
    if (r.says.trim() !== "" || r.stand === undefined) return own[i];
    const at = r.box === undefined ? 0 : r.box.x + r.box.w / 2;
    const gap = [...r.stand.gaps].sort((a, b) => Math.abs(a.x + a.w / 2 - at) - Math.abs(b.x + b.w / 2 - at))[0];
    return gap === undefined ? undefined : { x: gap.x, y: gap.y - line, w: gap.w, h: line };
  });
}

type InBook = { box: readonly [number, number, number, number]; items: ReadonlyMap<string, Question> } | undefined;
const placed = (e: NonNullable<InBook>): Question[] => [...e.items.values()].filter((q) => q.lines.length + q.gaps.length > 0);
/** The book says where most of an exercise's questions stand on this picture: nobody has to say it. */
export const isPlaced = ({ carry }: Pick<Writing, "carry">, e: InBook, questions: number): boolean => carry !== undefined && e !== undefined && placed(e).length > 0 && placed(e).length >= OWN * questions;

/** The part of the picture an exercise has in the book: its questions where most of them are known, else the exercise with its instruction, unless that is most of a page. */
export function partOf({ carry }: Pick<Writing, "carry">, e: InBook, questions: number): Box | undefined {
  if (carry === undefined || e === undefined) return undefined;
  const known = placed(e);
  const tops = known.flatMap((q) => [...q.lines.map((l) => l[1]), ...q.gaps.map((g) => g[1] - 0.012)]);
  const whole = isPlaced({ carry }, e, questions) ? ([e.box[0], Math.min(...tops), e.box[2], Math.max(...known.map((q) => q.end))] as const) : e.box[3] - e.box[1] < 0.4 ? e.box : undefined;
  if (whole === undefined) return undefined;
  const [[x0, y0], [x1, y1]] = [carry(whole[0], whole[1]), carry(whole[2], whole[3])];
  const [x, y] = [Math.max(0, x0 - 0.01), Math.max(0, y0 - 0.01)];
  return { x, y, w: Math.min(1, x1 + 0.01) - x, h: Math.min(1, y1 + 0.01) - y };
}
