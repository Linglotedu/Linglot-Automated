/**
 * The red marks on a graded page (feature design §5.1 step 5), written the way a teacher writes with a red pen: an SVG overlay drawn
 * on the upright page and saved as PNG. A tick beside a right item; a wrong answer crossed out with the key written beside it
 * where the page is empty (on the line itself when the student left it blank; in the margin with its number in a crowded text), never over
 * print or writing; no sign of a doubt, which only the teachers hear of (BS-7); the score plain, in an empty place at the top right of the
 * sheet; the student's name at its top left, so that the teacher passes it on to the right group; the comment at the bottom: inside the page
 * where no answer sits there, else on a white strip added below it. Everything is as large as the student's own writing. A wrong item the
 * vision tier gave no place for is listed under the comment instead, with its key; the strip grows to hold them (past 30 such items a last
 * line says how many more there are).
 *
 * The fonts are embedded (`packs/linglot/assets/fonts`, with their licences): Mynerve, a pen hand with Vietnamese, for the marks, and
 * DejaVu Sans Bold (cut to Latin and Vietnamese) for the drawn tables and for letters the hand lacks. The release copies them to
 * `assets/fonts`. `@napi-rs/canvas` is loaded only when a page is drawn, as in `media/pages.ts`.
 */
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TICK, type Box, type Graded } from "../domain/scoring.js";
import { bitmapWork } from "../media/turn.js";

/** The teacher's red pen. */
export const MARK_RED = "#D81E1E";
/** The family name the embedded font is registered under. */
export const MARK_FONT = "LinglotMarks";
const FONT_FILE = "DejaVuSans-Bold.ttf";
/** The pen hand of the marks; a letter it lacks (phonetics) is drawn in the other font. */
export const HAND_FONT = "LinglotHand";
const HAND_FILE = "Mynerve.ttf";
/** Plain text on the pages drawn from documents: every Vietnamese letter and phonetic sign (bold is `MARK_FONT`). */
export const TEXT_FONT = "LinglotText";
const HAND_FAMILY = `${HAND_FONT}, ${MARK_FONT}`;

/** The corners of the sheet of paper on a photo, as fractions of it: top left, top right, bottom right, bottom left. */
export type Corners = readonly { x: number; y: number }[];

type OverlayInput = {
  /** The normalised page's size in pixels. */
  width: number;
  height: number;
  items: readonly Graded[];
  /** The score as people write it ("9,5"); none when no item is graded. */
  score?: string | undefined;
  /** The comment drawn at the bottom; none when empty. */
  comment?: string | undefined;
  /** The student's name, at the top of every page. */
  name?: string | undefined;
  /** How much of a region of the page is dark (0 to 1): marks go where the page is empty. Absent: an empty page. */
  ink?: ((x0: number, y0: number, x1: number, y1: number) => number) | undefined;
  /** The printed line, solid or dotted, an answer at this place stands on, from its left end to its right one. Absent, or none there: not known. */
  line?: ((place: Rect, reach: number) => readonly [Corners[number], Corners[number]] | undefined) | undefined;
  /** Where the sheet lies on a photo that also shows the table. Absent: it fills the photo. */
  sheet?: Corners | undefined;
};

/** The overlay and the size of the picture it belongs on (taller than the page when the comment needed a strip below). */
type Overlay = { svg: string; width: number; height: number };

/** The width of `text` drawn at `px` pixels. */
export type Measure = (text: string, px: number) => number;

/** Characters XML 1.0 cannot carry (control characters, lone surrogates, U+FFFE/U+FFFF): OCR text may hold them. */
const XML_ILLEGAL = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;
/** `s` with the characters XML cannot carry removed. */
const xmlSafe = (s: string): string => s.replace(XML_ILLEGAL, "");
const esc = (s: string): string => xmlSafe(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const r1 = (x: number): number => Math.round(x * 10) / 10;

/** At most this many unplaced wrong items are listed; a last line says how many more there are. */
const MAX_UNPLACED = 30;

/** "Bài 2, câu 9: went" for an item with no place on the page. */
const unplacedLabel = (it: Graded, key: string): string => `Bài ${it.exercise}, câu ${it.item}: ${key === "" ? "sai" : key}`;

/** Small, always the same unevenness for the same mark: a hand is never exact, and the same page gives the same picture. */
function wobble(seed: string): () => number {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ (ch.codePointAt(0) ?? 0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (((h ^= h >>> 16) >>> 0) / 4294967296) * 2 - 1;
  };
}

/** Words of `text` in lines no wider than `max`; a word wider than a line is cut by letters. */
export function wrapText(text: string, px: number, max: number, measure: Measure): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/u).filter((w) => w !== "")) {
    const next = line === "" ? word : `${line} ${word}`;
    if (measure(next, px) <= max) {
      line = next;
      continue;
    }
    if (line !== "") lines.push(line);
    line = "";
    let rest = word;
    while (measure(rest, px) > max && rest.length > 1) {
      let n = rest.length - 1;
      while (n > 1 && measure(rest.slice(0, n), px) > max) n--;
      lines.push(rest.slice(0, n));
      rest = rest.slice(n);
    }
    line = rest;
  }
  if (line !== "") lines.push(line);
  return lines;
}

const overlaps = (b: Box, H: number, y0: number, y1: number): boolean => b.y * H < y1 && (b.y + b.h) * H > y0;

type Rect = { x: number; y: number; w: number; h: number };
const within = (sheet: Corners, x: number, y: number): boolean =>
  sheet.every((a, i) => {
    const b = sheet[(i + 1) % sheet.length] ?? a;
    return (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) > -1;
  });
const shared = (a: Rect, b: Rect): number => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/**
 * The SVG of the marks for one page. Pure: `measure` gives text widths in the hand (the drawing uses the font's own; tests may too).
 */
export function overlaySvg(o: OverlayInput, measure: Measure): Overlay {
  const W = o.width;
  const H = o.height;
  const margin = Math.round(W * 0.03);
  const pen = r1(Math.max(2, W * 0.0032));
  const parts: string[] = [];
  const unplaced: string[] = [];
  const ink = o.ink ?? (() => 0);
  // A box many times as high as the others is a slip of the reader: its top is right, so it gets the usual height.
  const usual = o.items.flatMap((it) => (it.box === undefined ? [] : [it.box.h])).sort((a, b) => a - b);
  const mid = usual[Math.floor(usual.length / 2)] ?? 0;
  const rects = (b: Box): Rect => ({ x: b.x * W, y: b.y * H, w: b.w * W, h: (usual.length > 4 && b.h > 0.1 && b.h > mid * 5 ? mid : b.h) * H });

  // One size for the whole page, from the student's own writing.
  const heights = o.items.flatMap((it) => (it.box === undefined ? [] : [it.box.h * H])).sort((a, b) => a - b);
  const size = clamp((heights[Math.floor(heights.length / 2)] ?? W * 0.024) * 0.92, W * 0.018, W * 0.028);

  const stroke = (d: string, width = pen): string => `<path d="${d}" fill="none" stroke="${MARK_RED}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
  /** Handwriting straight on the page: nothing is painted under it, the page stays as it was. */
  const write = (text: string, x: number, y: number, px: number, turn = 0): string => `<text x="${r1(x)}" y="${r1(y)}" font-size="${r1(px)}"${turn === 0 ? "" : ` transform="rotate(${r1(turn)} ${r1(x)} ${r1(y)})"`}>${esc(text)}</text>`;

  const answers: readonly Rect[] = o.items.flatMap((it) => (it.box === undefined ? [] : [rects(it.box)]));
  /** What is written so far; answers count as taken, marked or not. */
  const taken: Rect[] = [...answers];

  // The table beside the sheet is empty too, but a teacher writes on the paper. Corners with the answers outside them are a slip of the reader.
  const seen = (o.sheet ?? []).map((p) => ({ x: p.x * W, y: p.y * H }));
  const on = o.items.flatMap(({ box: b }) => (b === undefined ? [] : [within(seen, (b.x + b.w / 2) * W, (b.y + b.h / 2) * H)]));
  const sheet: Corners = seen.length === 4 && on.filter(Boolean).length >= 0.8 * on.length ? seen : [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
  const onSheet = (r: Rect): boolean => [r.x, r.x + r.w].every((x) => [r.y, r.y + r.h].every((y) => within(sheet, x, y)));
  const [left, right, low] = sheet as [Corners[number], Corners[number], Corners[number]];
  const [wide, high] = [right.x - left.x, low.y - right.y];
  const edge = wide * 0.03;

  /** Written at the top of the sheet, as near that corner as there is an empty place, smaller where there is little room. */
  const atTop = (text: string, side: "left" | "right", full: number, turn: number): Rect => {
    let best: (Rect & { px: number }) | undefined;
    let least = Infinity;
    for (const px of [full, full * 0.85, full * 0.7]) {
      const [w, h] = [measure(text, px) * 1.05, px * 0.95];
      for (let down = edge * 0.6; down < high * 0.16; down += px * 0.12) {
        for (let along = edge; along === edge || along + w < wide * 0.55; along += px * 0.2) {
          const r = { x: side === "left" ? left.x + along : right.x - along - w, y: (side === "left" ? left.y : right.y) + down, w, h };
          const cost = ink(r.x, r.y, r.x + w, r.y + h) * 30 + (onSheet(r) ? 0 : 60) + (taken.reduce((sum, t) => sum + shared(r, t), 0) / (w * h)) * 10 + along / wide + (down / high) * 3 + (1 - px / full) * 2;
          if (cost < least) [best, least] = [{ ...r, px }, cost];
        }
      }
    }
    const at = best ?? { x: margin, y: margin, w: measure(text, full), h: full, px: full };
    taken.push(at);
    parts.push(write(text, at.x, at.y + at.px * 0.8, at.px, turn));
    return at;
  };
  // The score first, large: no ring and no patch behind it.
  const score = o.score === undefined || o.score === "" ? undefined : atTop(o.score, "right", Math.max(30, wide * 0.075), -3);
  const name = xmlSafe(o.name ?? "").trim();
  if (name !== "") {
    // Made smaller when the name is long, so it never runs under the score.
    const room = (score?.x ?? right.x - edge) - left.x - 2.5 * edge;
    const full = Math.max(20, wide * 0.04);
    atTop(name, "left", Math.max(10, Math.min(full, (full * room) / Math.max(1, measure(name, full)))), 0);
  }

  type Spot = Rect & { scale: number; far: number };
  /** The answers of other lines than this one's. */
  const othersOf = (own: Rect): Rect[] => answers.filter((t) => t.y + t.h / 2 < own.y || t.y + t.h / 2 > own.y + own.h);
  /** Nearer to the line of another answer, or a line further off than right above or below, a correction reads as another one's. */
  const readsAsOther = (own: Rect, r: Rect): boolean => {
    const off = (t: Rect): number => Math.abs(t.y + t.h / 2 - r.y - r.h / 2);
    return off(own) > own.h / 2 + r.h / 2 + 0.7 * size || othersOf(own).some((t) => off(t) < off(own) - 0.2 * size && t.x - 6 * size < r.x + r.w && t.x + t.w + 6 * size > r.x);
  };
  /**
   * The best empty place for something `w` × `h` near an answer: never on print, writing or another mark. Where there is no room it is
   * written smaller, down to `smallest`, or further off. Undefined when the whole neighbourhood is full.
   */
  const place = (own: Rect, w0: number, h0: number, smallest: number, reach: number): Spot | undefined => {
    let best: Spot | undefined;
    let least = Infinity;
    // As far as the text itself reaches from there: two corrections of two lines each came to lie on each other.
    const near = taken.filter((t) => t.y < own.y + own.h + reach + h0 && t.y + t.h > own.y - reach - h0);
    /** On the line of another question it reads as that one's correction. */
    const others = othersOf(own);
    const strange = (y: number, h: number): boolean => others.some((t) => Math.abs(t.y + t.h / 2 - y - h / 2) < 0.5 * Math.min(t.h, size));
    for (const scale of [1, 0.88, 0.76, 0.66, 0.57].filter((k) => k >= smallest)) {
      const [w, h] = [w0 * scale, h0 * scale];
      // Fine steps close by, where a few pixels decide between two lines of print; coarse ones further off.
      const step = Math.max(2, size * 0.14, reach / 24);
      const across = step * 1.6;
      for (let y = Math.max(0, own.y - reach - h); y <= Math.min(H - h, own.y + own.h + reach); y += step) {
        for (let x = Math.max(margin * 0.3, own.x - reach * 2.2 - w); x <= Math.min(W - margin * 0.3 - w, own.x + own.w + reach * 2.2); x += across) {
          const dx = Math.max(0, own.x - (x + w), x - (own.x + own.w));
          const dy = Math.max(0, own.y - (y + h), y - (own.y + own.h));
          // On the same line it surely belongs to the answer; above it is where a teacher looks next.
          const level = Math.abs(y + h / 2 - (own.y + own.h / 2)) / size;
          const cost = (dx + dy * 1.7) / size + (dx === 0 && dy === 0 ? 0.3 : 0) + level * 0.9 + (1 - scale) * 5 + (x + w < own.x ? 0.5 : 0) + (y > own.y + own.h ? 0.25 : 0) + (strange(y, h) ? 1.5 : 0);
          if (cost >= least) continue;
          const pad = size * 0.06;
          if (ink(x, y + h * 0.06, x + w, y + h * 0.94) > 0.006) continue;
          if (near.some((t) => x - pad < t.x + t.w && x + w + pad > t.x && y < t.y + t.h && y + h > t.y)) continue;
          [best, least] = [{ x, y, w, h, scale, far: Math.hypot(dx, dy) }, cost];
        }
      }
    }
    return best;
  };

  /**
   * Where a tick goes (`s`: its size): on the answer's own line, right behind what is written there, or right before it (a letter circled in
   * front of its sentence); with no room on either side over the end of the word, as a teacher does. Never on another line, beside a heading
   * or further along the print: there it is another answer's.
   */
  const beside = (own: Rect, s: number): Rect => {
    // The place read for an answer often ends inside its last letters.
    const gap = size * 0.3;
    const empty = (x: number): boolean => ink(x, own.y + own.h * 0.15, x + gap, own.y + own.h * 0.8) <= 0.02;
    let end = own.x + own.w;
    for (let x = end; x <= end + size * 0.9; x += gap / 3) if (empty(x)) { end = x; break; }
    // What is rightly left empty has a place too, and the tick goes into it.
    const near = taken.filter((t) => t.y < own.y + own.h * 2 && t.y + t.h > own.y - s && (own.w > 0 || t.x !== own.x || t.y !== own.y));
    let best: Rect | undefined;
    let least = Infinity;
    const [air, step] = [size * 0.15, Math.max(1, size * 0.1)];
    for (const w of [s, s * 0.8]) {
      const spots = [...Array(12).keys()].flatMap((n) => [{ x: end + air + n * step, off: n * step }, { x: own.x - air - n * step - w, off: n * step + size * 0.5 }]);
      for (let y = own.y + own.h * 0.35 - w; y <= own.y + own.h * 0.9 - w * 0.5; y += Math.max(1, size * 0.08)) {
        for (const { x, off } of spots) {
          const cost = (off + Math.abs(y + w / 2 - (own.y + own.h * 0.4))) / size + (1 - w / s) * 2;
          if (cost >= least || x < 0 || x + w > W || y < 0 || ink(x, y, x + w, y + w) > 0.006 || near.some((t) => x < t.x + t.w && x + w > t.x && y < t.y + t.h && y + w > t.y)) continue;
          [best, least] = [{ x, y, w, h: w }, cost];
        }
      }
    }
    return best ?? { x: clamp(end - s * 0.4, 0, W - s), y: Math.max(0, own.y + own.h * 0.3 - s / 2), w: s, h: s };
  };

  /** Behind the last word of the printed line the answer stands in, where the page is empty for as long as it takes; never past a gap in the line, where the next column begins. */
  const atLineEnd = (own: Rect, w: number, h: number): Spot | undefined => {
    const [mid, step] = [own.y + own.h / 2, Math.max(1, size * 0.06)];
    let end = own.x + own.w;
    for (let x = end; x < W && x - end < size * 0.9; x += step) if (ink(x, mid - size * 0.3, x + step, mid + size * 0.3) > 0.04) end = x + step;
    const r = { x: end + size * 0.35, y: mid - h / 2, w, h };
    const free = r.x + w < W - margin * 0.3 && ink(r.x, r.y + h * 0.1, r.x + w, r.y + h * 0.9) <= 0.006 && !taken.some((t) => shared(r, t) > 0);
    return free ? { ...r, scale: 1, far: 0 } : undefined;
  };

  // In one line or in two, whichever finds a better place right beside the answer, as long as it is easily read there. In a crowded text there
  // is none, and beside an empty line it could be the answer to another: then it goes to the end of its own line, or to the nearest empty part of
  // the page, with the number of its question, as in a margin ("3. a few"). False when the page is full.
  const put = (text: string, own: Rect, px: number, item: string, blank: boolean, j: () => number): boolean => {
    const tries = (line: string, smallest: number, reach: number) =>
      [[line], wrapText(line, px, Math.max(W * 0.12, measure(line, px) * 0.62), measure)].filter((l, n) => n === 0 || l.length === 2).flatMap((lines) => {
        const r = place(own, Math.max(...lines.map((x) => measure(x, px))) * 1.02, px * 0.98 * lines.length, smallest, reach);
        return r === undefined || (line === text && readsAsOther(own, r)) ? [] : [{ lines, r, cost: r.far / size + (1 - r.scale) * 5 + lines.length * 0.4 }];
      }).sort((a, b) => a.cost - b.cost)[0];
    const numbered = `${item}. ${text}`;
    // On a phone nothing smaller than the print of the page is read.
    const least = (scale: number): number => Math.min(0.88, Math.max(scale, (W * 0.0135) / px));
    const behind = blank ? undefined : atLineEnd(own, measure(numbered, px) * 1.02, px * 0.98);
    const found = (blank ? undefined : tries(text, 0.76, size * 0.6)) ?? (behind === undefined ? undefined : { lines: [numbered], r: behind }) ?? (blank ? undefined : tries(text, least(0.57), size * 0.4)) ?? tries(numbered, least(0.66), size * 6) ?? tries(numbered, least(0.57), W * 0.35);
    if (found === undefined) return false;
    const { lines, r } = found;
    const small = px * r.scale;
    taken.push(r);
    const turn = 0.7 * j() - 0.3;
    lines.forEach((x, n) => parts.push(write(x, r.x, r.y + small * (0.78 + 0.98 * n), small, turn)));
    return true;
  };

  // Corrections are written first, the short ones on their own lines before the long ones; ticks fit in anywhere.
  const turnOf = (it: Graded): number => (it.verdict === "right" && it.fix !== undefined ? 0 : it.verdict !== "wrong" ? 2 : measure(xmlSafe(it.key ?? "").trim(), size) > W * 0.25 ? 1 : 0);
  const order = o.items.map((it, n) => ({ it, n })).sort((a, b) => turnOf(a.it) - turnOf(b.it) || a.n - b.n);
  for (const { it } of order) {
    // Nothing beside what does not count: the line to the teachers names it.
    if (it.verdict === "excluded" || it.verdict === "unsure") continue;
    // A sentence that was right as it is printed, and was changed: a ✓ behind what is crossed out would be read as praise.
    const key = it.key === TICK && /\p{L}{2}/u.test(it.answer) ? "no mistake" : it.verdict === "wrong" ? xmlSafe(it.key ?? "").trim() : "";
    if (it.box === undefined) {
      // A wrong item with no place is listed under the comment.
      if (it.verdict === "wrong") unplaced.push(unplacedLabel(it, key));
      continue;
    }
    const own = rects(it.box);
    const j = wobble(`${it.exercise}/${it.item}/${it.answer}`);
    const px = size * (1 + 0.04 * j());
    if (it.verdict === "right") {
      const r = beside(it.answer.trim() === "" ? { ...own, w: 0 } : own, px * 0.8);
      taken.push(r);
      const [x, y, k] = [r.x, r.y + r.h, r.w];
      parts.push(stroke(`M ${r1(x)} ${r1(y - k * 0.42 + j())} Q ${r1(x + k * 0.2)} ${r1(y - k * 0.25)} ${r1(x + k * 0.32)} ${r1(y - k * 0.04)} Q ${r1(x + k * 0.5)} ${r1(y - k * 0.6)} ${r1(x + k * (0.95 + 0.06 * j()))} ${r1(y - k * 0.98)}`));
      // One word misspelt and nothing else wrong: that word, as it should be, behind the tick.
      if (it.fix !== undefined) put(xmlSafe(it.fix).trim(), { ...own, w: Math.max(own.w, r.x + r.w - own.x) }, px * 0.9, it.item, false, j);
      continue;
    }
    const blank = it.answer.trim() === "";
    if (!blank) {
      const y = own.y + own.h * 0.55;
      const lean = own.h * 0.07;
      parts.push(stroke(`M ${r1(own.x - size * 0.1)} ${r1(y + lean * (1 + j()))} Q ${r1(own.x + own.w * 0.45)} ${r1(y - lean * (1.5 + j()))} ${r1(own.x + own.w + size * 0.1)} ${r1(y - lean * j())}`));
    }
    if (key === "") {
      // No key to show: a cross.
      const r = beside(own, px * 0.6);
      taken.push(r);
      parts.push(stroke(`M ${r1(r.x)} ${r1(r.y)} L ${r1(r.x + r.w)} ${r1(r.y + r.h)} M ${r1(r.x + r.w)} ${r1(r.y + r.h * 0.05)} L ${r1(r.x)} ${r1(r.y + r.h * 0.95)}`));
      continue;
    }
    // A blank line is where the answer goes, small if it is long, when nothing is written there. The place read for it is a few pixels off
    // or takes in a printed word: the line itself is on the page.
    if (blank && own.w > size) {
      const [from, to] = o.line?.(own, size * 0.6) ?? [{ x: own.x, y: own.y + own.h * 0.85 }, { x: own.x + own.w, y: own.y + own.h * 0.85 }];
      const [wide, fall] = [to.x - from.x, to.y - from.y];
      const fit = Math.min(1, wide / measure(key, px));
      const [w, h] = [measure(key, px) * fit, px * fit];
      const r: Rect = { x: from.x + (wide - w) / 2, y: Math.min(from.y, to.y) - h * 0.82, w, h };
      if (h >= W * 0.0105 && ink(r.x, r.y, r.x + w, r.y + h * 0.65) < 0.02 && !taken.some((t) => shared(r, t) > 0 && !(Math.abs(t.x - own.x) < 1 && Math.abs(t.y - own.y) < 1))) {
        taken.push(r);
        parts.push(write(key, r.x, from.y + (fall * (r.x - from.x)) / wide, h, (Math.atan2(fall, wide) * 180) / Math.PI + 0.3 * j()));
        continue;
      }
    }
    if (!put(key, own, px, it.item, blank, j)) unplaced.push(unplacedLabel(it, key));
  }

  let outH = H;
  const px = Math.max(16, W * 0.03);
  const lh = px * 1.3;
  const maxW = W - 2 * margin;
  // The comment first, then every unplaced wrong item: the strip below the page grows to hold them all.
  const comment = xmlSafe(o.comment ?? "").trim();
  const listed = unplaced.length > MAX_UNPLACED ? [...unplaced.slice(0, MAX_UNPLACED), `… và ${unplaced.length - MAX_UNPLACED} câu sai nữa`] : unplaced;
  const lines = [...(comment !== "" ? [comment] : []), ...listed].flatMap((t) => wrapText(t, px, maxW, measure));
  if (lines.length > 0) {
    const band = lines.length * lh + px;
    let y0 = H - band;
    if (y0 < H * 0.5 || !onSheet({ x: margin, y: y0, w: maxW, h: band }) || o.items.some((it) => it.box !== undefined && overlaps(it.box, H, y0 - size, H)) || ink(0, y0, W, H) > 0.02) {
      // No free space at the bottom of the page: a white strip below it.
      y0 = H;
      outH = Math.ceil(H + band);
      parts.push(`<rect x="0" y="${r1(y0)}" width="${W}" height="${r1(band)}" fill="#FFFFFF"/>`);
    }
    lines.forEach((l, i) => parts.push(write(l, margin, y0 + px * 0.5 + lh * i + px, px)));
  }

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${outH}" viewBox="0 0 ${W} ${outH}">`,
    `<g fill="${MARK_RED}" font-family="${HAND_FAMILY}">`,
    ...parts,
    "</g></svg>",
  ].join("");
  return { svg, width: W, height: outH };
}

// --- drawing -----------------------------------------------------------------------------------------------------------------

type CanvasLib = typeof import("@napi-rs/canvas");
let canvasLib: Promise<CanvasLib> | undefined;

/** The embedded font: beside the sources in development, in `assets/fonts` in a release bundle. */
export function markFontPath(file = FONT_FILE): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const tries = [join(here, "..", "..", "assets", "fonts", file), join(here, "..", "..", "..", "assets", "fonts", file), join(here, "assets", "fonts", file)];
  const found = tries.find((p) => existsSync(p));
  if (found === undefined) throw new Error(`The marking font ${file} is missing (looked in ${tries.join(", ")})`);
  return found;
}

/** The canvas library with the mark font registered (once). */
export function loadMarks(): Promise<CanvasLib> {
  canvasLib ??= import("@napi-rs/canvas").then((lib) => {
    if (!lib.GlobalFonts.has(MARK_FONT)) lib.GlobalFonts.registerFromPath(markFontPath(), MARK_FONT);
    if (!lib.GlobalFonts.has(HAND_FONT)) lib.GlobalFonts.registerFromPath(markFontPath(HAND_FILE), HAND_FONT);
    if (!lib.GlobalFonts.has(TEXT_FONT)) lib.GlobalFonts.registerFromPath(markFontPath("DejaVuSans.ttf"), TEXT_FONT);
    return lib;
  });
  return canvasLib;
}

/** Text widths in the tables' font, or in the marks' hand, from the canvas library. */
export async function fontMeasure(family: "table" | "hand" = "table"): Promise<Measure> {
  const lib = await loadMarks();
  const g = lib.createCanvas(1, 1).getContext("2d");
  return (text, px) => {
    g.font = `${px}px ${family === "hand" ? HAND_FAMILY : MARK_FONT}`;
    return g.measureText(text).width;
  };
}

type AnnotateInput = Omit<OverlayInput, "width" | "height" | "ink"> & {
  /** The normalised page (from `media/pages.ts`). */
  page: { path: string; width: number; height: number };
  /** Where the PNG goes. */
  out: string;
};

const INK_SIDE = 1100;
/** A line to write on is followed in steps of this many pixels of the grey copy. */
const STEP = 8;

/**
 * How much print and writing any region of the page holds, from a grey copy: a pixel clearly darker than its surroundings. A shaded box or
 * a shadow is no ink by itself, so that a correction can still go between the lines printed on it; a photo is full of it. And where the
 * lines to write on run: a dotted one is too faint to be ink, but it is thin, with paper right above and below it, which print never is.
 */
function inkOf(lib: CanvasLib, page: Awaited<ReturnType<CanvasLib["loadImage"]>>, size: { width: number; height: number }): Required<Pick<OverlayInput, "ink" | "line">> {
  const k = Math.min(1, INK_SIDE / Math.max(size.width, size.height));
  const [w, h] = [Math.max(1, Math.round(size.width * k)), Math.max(1, Math.round(size.height * k))];
  const g = lib.createCanvas(w, h).getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, w, h);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  g.drawImage(page, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const grey = Float64Array.from({ length: w * h }, (_, i) => ((d[i * 4] ?? 0) * 299 + (d[i * 4 + 1] ?? 0) * 587 + (d[i * 4 + 2] ?? 0) * 114) / 1000);
  // Sums over every top-left rectangle, so a region costs four look-ups.
  const sums = (of: (i: number) => number): Float64Array => {
    const s = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) s[(y + 1) * (w + 1) + x + 1] = (s[y * (w + 1) + x + 1] ?? 0) + (s[(y + 1) * (w + 1) + x] ?? 0) - (s[y * (w + 1) + x] ?? 0) + of(y * w + x);
    return s;
  };
  const over = (s: Float64Array, a: number, b: number, c: number, e: number): number => (s[e * (w + 1) + c] ?? 0) - (s[b * (w + 1) + c] ?? 0) - (s[e * (w + 1) + a] ?? 0) + (s[b * (w + 1) + a] ?? 0);
  const light = sums((i) => grey[i] ?? 255);
  const R = 16;
  const dark = sums((i) => {
    const [x, y] = [i % w, Math.floor(i / w)];
    const [a, b, c, e] = [Math.max(0, x - R), Math.max(0, y - R), Math.min(w, x + R + 1), Math.min(h, y + R + 1)];
    return (grey[i] ?? 255) < over(light, a, b, c, e) / ((c - a) * (e - b)) - 42 ? 1 : 0;
  });
  return {
    ink: (x0, y0, x1, y1) => {
      const [a, b, c, e] = [clamp(Math.floor(x0 * k), 0, w), clamp(Math.floor(y0 * k), 0, h), clamp(Math.ceil(x1 * k), 0, w), clamp(Math.ceil(y1 * k), 0, h)];
      const area = (c - a) * (e - b);
      return area <= 0 ? 0 : over(dark, a, b, c, e) / area;
    },
    line: (place, reach) => {
      /** How much darker this row is, for one step from `x`, than what is right above and below it. */
      const thin = (x: number, row: number): number => {
        if (x < 0 || x + STEP > w || row < 4 || row + 5 > h) return 0;
        const mean = (from: number, to: number): number => over(light, x, from, x + STEP, to) / ((to - from) * STEP);
        return Math.min(mean(row - 4, row - 2), mean(row + 3, row + 5)) - mean(row, row + 1);
      };
      /** Followed step by step to one end; on a photo a line leans a little. */
      const end = (x: number, row: number, step: number, least: number): Corners[number] => {
        const next = [row, row - 1, row + 1].reduce((best, r) => (thin(x + step, r) > thin(x + step, best) ? r : best));
        return thin(x + step, next) < least ? { x: (step < 0 ? x : x + STEP) / k, y: (row + 0.5) / k } : end(x + step, next, step, least);
      };
      const [middle, foot, far] = [Math.round((place.x + place.w / 2) * k), (place.y + place.h * 0.75) * k, Math.ceil(reach * k)];
      return Array.from({ length: far * 2 + 1 }, (_, n) => Math.round(foot) - far + n)
        .filter((row) => thin(middle, row) >= 8)
        .sort((p, q) => Math.abs(p - foot) - Math.abs(q - foot))
        .map((row) => [end(middle, row, -STEP, thin(middle, row) * 0.4), end(middle, row, STEP, thin(middle, row) * 0.4)] as const)
        .find(([from, to]) => to.x - from.x > place.w * 0.6);
    },
  };
}

/** Draws the marks on the page and saves it as PNG at `out`. */
async function annotateNow(i: AnnotateInput): Promise<{ path: string; width: number; height: number }> {
  const lib = await loadMarks();
  const page = await lib.loadImage(i.page.path);
  const overlay = overlaySvg({ width: i.page.width, height: i.page.height, items: i.items, score: i.score, comment: i.comment, name: i.name, sheet: i.sheet, ...inkOf(lib, page, i.page) }, await fontMeasure("hand"));
  const marks = await lib.loadImage(Buffer.from(overlay.svg, "utf8"));
  const c = lib.createCanvas(overlay.width, overlay.height);
  const g = c.getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, overlay.width, overlay.height);
  g.drawImage(page, 0, 0, i.page.width, i.page.height);
  g.drawImage(marks, 0, 0, overlay.width, overlay.height);
  await mkdir(dirname(i.out), { recursive: true });
  await writeFile(i.out, await c.encode("png"));
  return { path: i.out, width: overlay.width, height: overlay.height };
}
export const annotate = bitmapWork(annotateNow);

/** Self-test: the font is there and a mark with Vietnamese diacritics draws (release bundle and Docker image). */
export async function annotateSelfTest(): Promise<void> {
  const lib = await loadMarks();
  const measure = await fontMeasure("hand");
  if (!(measure("Nhận xét ✓", 20) > 0)) throw new Error("the marking font does not measure text");
  const svg = overlaySvg({ width: 200, height: 200, items: [], score: "9,5", comment: "Ệ", name: "Minh" }, measure).svg;
  await lib.loadImage(Buffer.from(svg, "utf8"));
}
