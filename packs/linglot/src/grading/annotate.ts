/**
 * The red marks on a graded page (feature design §5.1 step 5), written the way a teacher writes with a red pen: an SVG overlay drawn
 * on the upright page and saved as PNG. A tick beside a right item; a wrong answer crossed out with the key written in the nearest
 * empty place (on the line itself when the student left it blank); "?" beside an unsure one; the score in a hand-drawn circle at the
 * top; the student's name at the top left, so that the teacher passes it on to the right group; the comment at the bottom: inside the
 * page where no answer sits there, else on a white strip added below it. Everything is as large as the student's own writing. A wrong
 * item the vision tier gave no place for is listed under the comment instead, with its key; the strip grows to hold them (past 30
 * such items a last line says how many more there are).
 *
 * The fonts are embedded (`packs/linglot/assets/fonts`, with their licences): Mynerve, a pen hand with Vietnamese, for the marks, and
 * DejaVu Sans Bold (cut to Latin and Vietnamese) for the drawn tables and for letters the hand lacks. The release copies them to
 * `assets/fonts`. `@napi-rs/canvas` is loaded only when a page is drawn, as in `media/pages.ts`.
 */
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Box, Graded } from "../domain/scoring.js";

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

export type OverlayInput = {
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
};

/** The overlay and the size of the picture it belongs on (taller than the page when the comment needed a strip below). */
export type Overlay = { svg: string; width: number; height: number };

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
  const size = clamp(heights[Math.floor(heights.length / 2)] ?? W * 0.026, W * 0.022, W * 0.034);

  const stroke = (d: string, width = pen): string => `<path d="${d}" fill="none" stroke="${MARK_RED}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
  /** Handwriting, with a thin light edge so that it reads over print. */
  const write = (text: string, x: number, y: number, px: number, turn = 0): string => {
    const at = `x="${r1(x)}" y="${r1(y)}" font-size="${r1(px)}"${turn === 0 ? "" : ` transform="rotate(${r1(turn)} ${r1(x)} ${r1(y)})"`}`;
    return `<text ${at} stroke="#FFFFFF" stroke-opacity="0.8" stroke-width="${r1(px * 0.16)}" stroke-linejoin="round" aria-hidden="true">${esc(text)}</text><text ${at}>${esc(text)}</text>`;
  };

  /** What is written so far; answers count as taken, marked or not. */
  const taken: Rect[] = o.items.flatMap((it) => (it.box === undefined ? [] : [rects(it.box)]));

  // The score first: it has the largest claim on the top of the page.
  let scoreLeft = W - margin;
  if (o.score !== undefined && o.score !== "") {
    const px = Math.max(30, W * 0.085);
    const w = measure(o.score, px);
    const [rx, ry] = [w / 2 + px * 0.42, px * 0.72];
    const cx = W - margin - rx;
    const cy = margin + ry;
    const j = wobble(`score${o.score}`);
    const p = (a: number, k: number): string => `${r1(cx + Math.cos(a) * rx * k)} ${r1(cy + Math.sin(a) * ry * k)}`;
    // Once round and a little over, not quite closing on itself.
    const round = Array.from({ length: 15 }, (_, i) => p(-2.2 + (i * 6.9) / 14, 1 + 0.035 * j() + (i / 14) * 0.05));
    let d = `M ${round[0] ?? ""}`;
    for (let i = 1; i < round.length - 1; i++) {
      const [ax, ay] = (round[i] ?? "0 0").split(" ").map(Number) as [number, number];
      const [bx, by] = (round[i + 1] ?? "0 0").split(" ").map(Number) as [number, number];
      d += ` Q ${r1(ax)} ${r1(ay)} ${r1((ax + bx) / 2)} ${r1((ay + by) / 2)}`;
    }
    scoreLeft = cx - rx - margin * 0.5;
    taken.push({ x: cx - rx, y: cy - ry, w: rx * 2, h: ry * 2 });
    parts.push(`<ellipse cx="${r1(cx)}" cy="${r1(cy)}" rx="${r1(rx)}" ry="${r1(ry)}" fill="#FFFFFF" fill-opacity="0.72"/>`, stroke(d, r1(pen * 1.5)), write(o.score, cx - w / 2, cy + px * 0.33, px, -3));
  }

  const name = xmlSafe(o.name ?? "").trim();
  if (name !== "") {
    // Made smaller when the name is long, so it never runs under the score.
    const room = scoreLeft - 2 * margin;
    const full = Math.max(20, W * 0.04);
    const px = Math.max(10, Math.min(full, (full * room) / Math.max(1, measure(name, full))));
    taken.push({ x: margin, y: margin, w: measure(name, px), h: px * 1.2 });
    parts.push(write(name, margin, margin + px, px));
  }

  /** The best place for something `w` × `h` near an answer: on the page, on nothing written, on as little print as there is. */
  const place = (own: Rect, w: number, h: number): Rect => {
    const pad = size * 0.3;
    const mid = own.y + own.h / 2 - h / 2;
    const above = own.y - h * 0.95;
    const below = own.y + own.h + size * 0.05;
    const right = own.x + own.w + pad;
    const spots: [number, number][] = [
      [right, mid], [own.x, above], [own.x, below], [right, above], [right, below], [own.x - pad - w, mid],
      [own.x + own.w - w, above], [own.x + own.w - w, below], [own.x, above - h * 0.6], [own.x, below + h * 0.6],
    ];
    let best: Rect | undefined;
    let least = Infinity;
    spots.forEach(([x0, y0], i) => {
      const r: Rect = { x: clamp(x0, pad, Math.max(pad, W - pad - w)), y: clamp(y0, 0, Math.max(0, H - h)), w, h };
      const moved = Math.abs(r.x - x0) + Math.abs(r.y - y0);
      const covered = taken.reduce((sum, t) => sum + shared(r, t), 0) / (w * h);
      // A line further off is read as another item's correction: only when everything nearer is written on.
      const far = Math.max(0, Math.abs(r.y + h / 2 - (own.y + own.h / 2)) - (own.h + h) / 2) / size;
      const cost = i * 0.04 + covered * 4 + ink(r.x, r.y, r.x + w, r.y + h) * 1.6 + far * 1.5 + moved / W;
      if (cost < least) [best, least] = [r, cost];
    });
    return best as Rect;
  };

  // Corrections are written first, the short ones on their own lines before the long ones; ticks fit in anywhere.
  const turnOf = (it: Graded): number => (it.verdict !== "wrong" ? 2 : measure(xmlSafe(it.key ?? "").trim(), size) > W * 0.25 ? 1 : 0);
  const order = o.items.map((it, n) => ({ it, n })).sort((a, b) => turnOf(a.it) - turnOf(b.it) || a.n - b.n);
  for (const { it } of order) {
    if (it.verdict === "excluded") continue;
    const key = it.verdict === "wrong" ? xmlSafe(it.key ?? "").trim() : "";
    if (it.box === undefined) {
      // A wrong item with no place is listed under the comment; an unsure one is named in the line to the teachers.
      if (it.verdict === "wrong") unplaced.push(unplacedLabel(it, key));
      continue;
    }
    const own = rects(it.box);
    const j = wobble(`${it.exercise}/${it.item}/${it.answer}`);
    const px = size * (1 + 0.04 * j());
    if (it.verdict === "right") {
      const s = px * 0.9;
      const near = place(own, s, s);
      // No room beside it: over the end of the word, as one does.
      const crowded = taken.reduce((sum, t) => sum + shared(near, t), 0) > s * s * 0.15 || Math.abs(near.y + s / 2 - (own.y + own.h / 2)) > own.h * 0.5 + s * 0.3;
      const r = crowded ? { x: clamp(own.x + own.w - s * 0.45, 0, W - s), y: own.y + own.h * 0.35 - s / 2, w: s, h: s } : near;
      taken.push(r);
      const [x, y] = [r.x, r.y + s];
      parts.push(stroke(`M ${r1(x)} ${r1(y - s * 0.42 + j())} Q ${r1(x + s * 0.2)} ${r1(y - s * 0.25)} ${r1(x + s * 0.32)} ${r1(y - s * 0.04)} Q ${r1(x + s * 0.5)} ${r1(y - s * 0.6)} ${r1(x + s * (0.95 + 0.06 * j()))} ${r1(y - s * 0.98)}`));
      continue;
    }
    if (it.verdict === "unsure") {
      // A whole exercise he could not judge (a listening without its recording) gets one "?", at its first question.
      const same = o.items.filter((x) => x.exercise === it.exercise);
      if (same.length > 1 && same.every((x) => x.verdict === "unsure") && same.find((x) => x.box !== undefined) !== it) continue;
      const r = place(own, measure("?", px * 1.2), px * 1.2);
      taken.push(r);
      parts.push(write("?", r.x, r.y + px, px * 1.2));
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
      const s = px * 0.7;
      const r = place(own, s, s);
      taken.push(r);
      parts.push(stroke(`M ${r1(r.x)} ${r1(r.y)} L ${r1(r.x + s)} ${r1(r.y + s)} M ${r1(r.x + s)} ${r1(r.y + s * 0.05)} L ${r1(r.x)} ${r1(r.y + s * 0.95)}`));
      continue;
    }
    // A long correction is written smaller, and in two lines when it still does not fit beside its answer.
    const beside = W - (own.x + own.w) - size;
    const small = measure(key, px) > Math.max(beside, W * 0.25) ? px * 0.82 : px;
    const lines = wrapText(key, small, Math.max(W * 0.25, Math.min(W * 0.45, beside)), measure);
    const w = Math.max(...lines.map((t) => measure(t, small)));
    const h = small * 1.1 * lines.length;
    // A blank line is where the answer goes, when it fits there.
    const r = blank && lines.length === 1 && w <= own.w * 1.15 ? { x: own.x + Math.max(0, (own.w - w) / 2), y: own.y + own.h / 2 - h / 2, w, h } : place(own, w, h);
    taken.push(r);
    const turn = 1.4 * j() - 0.8;
    lines.forEach((t, n) => parts.push(write(t, r.x, r.y + small * (0.85 + 1.1 * n), small, turn)));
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
    if (y0 < H * 0.5 || o.items.some((it) => it.box !== undefined && overlaps(it.box, H, y0 - size, H)) || ink(0, y0, W, H) > 0.02) {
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

export type AnnotateInput = Omit<OverlayInput, "width" | "height" | "ink"> & {
  /** The normalised page (from `media/pages.ts`). */
  page: { path: string; width: number; height: number };
  /** Where the PNG goes. */
  out: string;
};

const INK_SIDE = 500;

/** How dark any region of the page is, from a small grey copy: a pixel clearly darker than the paper counts as ink. */
function inkOf(lib: CanvasLib, page: Awaited<ReturnType<CanvasLib["loadImage"]>>, size: { width: number; height: number }): NonNullable<OverlayInput["ink"]> {
  const k = Math.min(1, INK_SIDE / Math.max(size.width, size.height));
  const [w, h] = [Math.max(1, Math.round(size.width * k)), Math.max(1, Math.round(size.height * k))];
  const g = lib.createCanvas(w, h).getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, w, h);
  g.drawImage(page, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const grey = Array.from({ length: w * h }, (_, i) => ((d[i * 4] ?? 0) * 299 + (d[i * 4 + 1] ?? 0) * 587 + (d[i * 4 + 2] ?? 0) * 114) / 1000);
  const paper = [...grey].sort((a, b) => a - b)[Math.floor(grey.length * 0.8)] ?? 255;
  // Sums over every top-left rectangle, so a region costs four look-ups.
  const sum = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) sum[(y + 1) * (w + 1) + x + 1] = (sum[y * (w + 1) + x + 1] ?? 0) + (sum[(y + 1) * (w + 1) + x] ?? 0) - (sum[y * (w + 1) + x] ?? 0) + ((grey[y * w + x] ?? 255) < paper * 0.8 ? 1 : 0);
  return (x0, y0, x1, y1) => {
    const [a, b, c, e] = [clamp(Math.floor(x0 * k), 0, w), clamp(Math.floor(y0 * k), 0, h), clamp(Math.ceil(x1 * k), 0, w), clamp(Math.ceil(y1 * k), 0, h)];
    const area = (c - a) * (e - b);
    if (area <= 0) return 0;
    return ((sum[e * (w + 1) + c] ?? 0) - (sum[b * (w + 1) + c] ?? 0) - (sum[e * (w + 1) + a] ?? 0) + (sum[b * (w + 1) + a] ?? 0)) / area;
  };
}

/** Draws the marks on the page and saves it as PNG at `out`. */
export async function annotate(i: AnnotateInput): Promise<{ path: string; width: number; height: number }> {
  const lib = await loadMarks();
  const page = await lib.loadImage(i.page.path);
  const overlay = overlaySvg({ width: i.page.width, height: i.page.height, items: i.items, score: i.score, comment: i.comment, name: i.name, ink: inkOf(lib, page, i.page) }, await fontMeasure("hand"));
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

/** Self-test: the font is there and a mark with Vietnamese diacritics draws (release bundle and Docker image). */
export async function annotateSelfTest(): Promise<void> {
  const lib = await loadMarks();
  const measure = await fontMeasure("hand");
  if (!(measure("Nhận xét ✓", 20) > 0)) throw new Error("the marking font does not measure text");
  const svg = overlaySvg({ width: 200, height: 200, items: [], score: "9,5", comment: "Ệ", name: "Minh" }, measure).svg;
  await lib.loadImage(Buffer.from(svg, "utf8"));
}
