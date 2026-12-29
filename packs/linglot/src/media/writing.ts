/**
 * Where on the picture of a page the student wrote, and the places read for the answers put right by it. The model that reads a page tells
 * the words and how far each line of them reaches, but how high it stands is now and then off by a line, for a whole exercise at once: the
 * right sentence is crossed out for the wrong one above it. The program sees the writing itself: on a page of the book everything that is not
 * print on its clean picture (`flatten.ts`), on other paper everything that is no ruled line.
 */
import type { Box } from "../domain/scoring.js";
import { breath, lay, shotOf, walk } from "./flatten.js";
import { inkOf } from "./level.js";
import type { Grey } from "./spots.js";
import { bitmapWork } from "./turn.js";

/** The pen on a picture, in small squares: 1 where there is some. `cell`: the side of a square, as shares of the picture. */
export type Writing = { w: number; h: number; on: Uint8Array };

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
async function printOn(path: string, clean: string): Promise<{ grey: Grey; print: Uint8Array } | undefined> {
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
  return { grey, print };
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
  const got = clean === undefined ? await shotOf(path).then(({ grey }) => ({ grey, print: rulesOn(grey) })) : await printOn(path, clean);
  if (got === undefined) return undefined;
  const { grey, print } = got;
  const [w, h] = [Math.ceil(grey.w / CELL), Math.ceil(grey.h / CELL)];
  const n = new Uint8Array(w * h);
  for (let y = 0; y < grey.h; y++) for (let x = 0; x < grey.w; x++) if (print[y * grey.w + x] === 0 && grey.px[y * grey.w + x]! < PEN) n[Math.floor(y / CELL) * w + Math.floor(x / CELL)]!++;
  return { w, h, on: n.map((v) => (v >= 2 ? 1 : 0)) };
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

/**
 * The places of one exercise, in its order, moved onto the writing. Each may be off by its own, but what is off is off together: a place that
 * moves otherwise than the one before it costs something, and so does moving at all.
 */
export function onThePen(page: Writing, reads: readonly Read[]): Box[] {
  const { w, h, on } = page;
  const asRead = reads.map((r) => r.box);
  if (reads.every((r) => r.letters === 0)) return asRead;
  const middle = (all: number[]): number => all.sort((a, b) => a - b)[all.length >> 1] ?? Infinity;
  // As high as the places, or as far as they are apart where they stand closer than that.
  const steps = reads.slice(1).map((r, i) => (r.box.y + r.box.h / 2 - reads[i]!.box.y - reads[i]!.box.h / 2) * h);
  const between = middle(steps.filter((v) => v > 0.006 * h));
  const line = Math.min(0.03 * h, Math.max(0.007 * h, Math.min(middle(reads.map((r) => r.box.h * h)), between)));
  // Per column of squares, how much writing there is above each row.
  const above = new Int32Array(w * (h + 1));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) above[(y + 1) * w + x] = above[y * w + x]! + on[y * w + x]!;
  const clampY = (y: number): number => Math.min(h, Math.max(0, Math.round(y)));
  /** The share of these columns with writing in them between two heights. */
  const covered = (x0: number, x1: number, y0: number, y1: number): number => {
    const [a, b] = [Math.max(0, Math.round(x0)), Math.min(w, Math.max(Math.round(x0) + 1, Math.round(x1)))];
    const [p, q] = [clampY(y0) * w, clampY(y1) * w];
    let n = 0;
    for (let x = a; x < b; x++) if (above[q + x]! > above[p + x]!) n++;
    return b > a ? n / (b - a) : 0;
  };
  /** How much of the writing around that height is right at it, not on the line above or below. */
  const atIt = (x0: number, x1: number, y0: number, y1: number): number => {
    const [a, b, more] = [Math.max(0, Math.round(x0)), Math.min(w, Math.round(x1) + 1), (y1 - y0) / 2];
    const [p, q, r, s] = [clampY(y0 - more) * w, clampY(y0) * w, clampY(y1) * w, clampY(y1 + more) * w];
    let [on, all] = [0, 0];
    for (let x = a; x < b; x++) [on, all] = [on + above[r + x]! - above[q + x]!, all + above[s + x]! - above[p + x]!];
    return all === 0 ? 0 : on / all;
  };
  const inkIn = (x0: number, x1: number, y0: number, y1: number): number => {
    let sum = 0;
    for (let x = Math.max(0, Math.round(x0)); x < Math.min(w, Math.round(x1)); x++) sum += above[clampY(y1) * w + x]! - above[clampY(y0) * w + x]!;
    return sum;
  };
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
