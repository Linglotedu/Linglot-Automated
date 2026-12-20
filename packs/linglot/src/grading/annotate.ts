/**
 * The red marks on a graded page (feature design §5.1 step 5): an SVG overlay drawn on the normalised page and saved as
 * PNG. ✓ beside a right item; a wrong answer struck through (a blank one circled) with the key beside it ("✗" when there is
 * no key to show); "?" beside an unsure one; the student's name at the top left, so that the teacher passes it on to the right
 * group; the score large at the top right and the comment at the bottom: inside the page where no answer sits there, else on a
 * white strip added below it. A wrong item the vision tier gave no place for is listed under the comment instead, with its key;
 * the strip grows to hold them (past 30 such items a last line says how many more there are).
 *
 * The font is embedded (`packs/linglot/assets/fonts`, DejaVu Sans Bold cut to Latin and Vietnamese, with its licence),
 * so diacritics draw the same on every machine; the release copies it to `assets/fonts`. `@napi-rs/canvas` is loaded
 * only when a page is drawn, as in `media/pages.ts`.
 */
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Box, Graded } from "../domain/scoring.js";

/** The teacher's red. */
export const MARK_RED = "#E00000";
/** The family name the embedded font is registered under. */
export const MARK_FONT = "LinglotMarks";
const FONT_FILE = "DejaVuSans-Bold.ttf";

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
};

/** The overlay and the size of the picture it belongs on (taller than the page when the comment needed a strip below). */
export type Overlay = { svg: string; width: number; height: number };

/** The width of `text` drawn in the mark font at `px` pixels. */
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

/** The mark beside an item, or none for an item left out of the score. */
function markOf(it: Graded): string | undefined {
  if (it.verdict === "right") return "✓";
  if (it.verdict === "wrong") {
    const key = xmlSafe(it.key ?? "").trim();
    return key !== "" ? key : "✗";
  }
  return it.verdict === "unsure" ? "?" : undefined;
}

/** "Bài 2, câu 9: went" for an item with no place on the page. */
const unplacedLabel = (it: Graded, mark: string): string => `Bài ${it.exercise}, câu ${it.item}: ${mark}`;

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

/**
 * The SVG of the marks for one page. Pure: `measure` gives text widths (the drawing uses the font's own; tests may too).
 * Sizes follow the page: marks from the answer's height (2.5–6% of the width), the score 10%, the name 4% and the comment 3% of it.
 */
export function overlaySvg(o: OverlayInput, measure: Measure): Overlay {
  const W = o.width;
  const H = o.height;
  const margin = Math.round(W * 0.03);
  const parts: string[] = [];
  const unplaced: string[] = [];
  const placed: Box[] = [];

  // Every answer's place counts as taken, marked or not.
  for (const it of o.items) if (it.box !== undefined) placed.push(it.box);
  for (const it of o.items) {
    const mark = markOf(it);
    if (mark === undefined) continue;
    if (it.box === undefined) {
      // A wrong item with no place is listed under the comment; an unsure one is named in the line to the teachers.
      if (it.verdict === "wrong") unplaced.push(unplacedLabel(it, mark));
      continue;
    }
    const b = it.box;
    const px = clamp(b.h * H * 1.1, W * 0.025, W * 0.06);
    if (it.verdict === "wrong") {
      const [x0, y0, bw, bh] = [b.x * W, b.y * H, b.w * W, b.h * H];
      const line = `stroke="${MARK_RED}" stroke-width="${r1(Math.max(2, W * 0.004))}"`;
      parts.push(
        it.answer.trim() === ""
          ? `<ellipse cx="${r1(x0 + bw / 2)}" cy="${r1(y0 + bh / 2)}" rx="${r1(bw / 2 + W * 0.006)}" ry="${r1(bh / 2 + W * 0.004)}" fill="none" ${line}/>`
          : `<line x1="${r1(x0)}" y1="${r1(y0 + bh * 0.6)}" x2="${r1(x0 + bw)}" y2="${r1(y0 + bh * 0.45)}" ${line}/>`,
      );
    }
    const w = measure(mark, px);
    const pad = W * 0.01;
    let x = (b.x + b.w) * W + pad;
    if (x + w > W - pad) x = b.x * W - pad - w;
    x = clamp(x, 0, Math.max(0, W - w));
    const y = clamp((b.y + b.h / 2) * H + px * 0.36, px, H);
    parts.push(`<text x="${r1(x)}" y="${r1(y)}" font-size="${r1(px)}">${esc(mark)}</text>`);
  }

  let scoreLeft = W - margin;
  if (o.score !== undefined && o.score !== "") {
    const px = Math.max(32, W * 0.1);
    const w = measure(o.score, px);
    const x = W - margin - w;
    const y = margin + px;
    scoreLeft = x - px * 0.25;
    parts.push(
      `<rect x="${r1(x - px * 0.25)}" y="${r1(margin - px * 0.1)}" width="${r1(w + px * 0.5)}" height="${r1(px * 1.35)}" rx="${r1(px * 0.2)}" fill="#FFFFFF" fill-opacity="0.85" stroke="${MARK_RED}" stroke-width="${r1(Math.max(2, px * 0.06))}"/>`,
      `<text x="${r1(x)}" y="${r1(y)}" font-size="${r1(px)}">${esc(o.score)}</text>`,
    );
  }

  const name = xmlSafe(o.name ?? "").trim();
  if (name !== "") {
    // Made smaller when the name is long, so it never runs under the score.
    const room = scoreLeft - 2 * margin;
    const full = Math.max(20, W * 0.04);
    const px = Math.max(10, Math.min(full, (full * room) / Math.max(1, measure(name, full))));
    const w = measure(name, px);
    parts.push(
      `<rect x="${r1(margin - px * 0.25)}" y="${r1(margin - px * 0.1)}" width="${r1(w + px * 0.5)}" height="${r1(px * 1.35)}" fill="#FFFFFF" fill-opacity="0.85"/>`,
      `<text x="${margin}" y="${r1(margin + px)}" font-size="${r1(px)}">${esc(name)}</text>`,
    );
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
    if (y0 < H * 0.5 || placed.some((b) => overlaps(b, H, y0, H))) {
      // No free space at the bottom of the page: a white strip below it.
      y0 = H;
      outH = Math.ceil(H + band);
    }
    parts.push(`<rect x="0" y="${r1(y0)}" width="${W}" height="${r1(band)}" fill="#FFFFFF" fill-opacity="${y0 === H ? "1" : "0.85"}"/>`);
    lines.forEach((l, i) => parts.push(`<text x="${margin}" y="${r1(y0 + px * 0.5 + lh * i + px)}" font-size="${r1(px)}">${esc(l)}</text>`));
  }

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${outH}" viewBox="0 0 ${W} ${outH}">`,
    `<g fill="${MARK_RED}" font-family="${MARK_FONT}">`,
    ...parts,
    "</g></svg>",
  ].join("");
  return { svg, width: W, height: outH };
}

// --- drawing -----------------------------------------------------------------------------------------------------------------

type CanvasLib = typeof import("@napi-rs/canvas");
let canvasLib: Promise<CanvasLib> | undefined;

/** The embedded font: beside the sources in development, in `assets/fonts` in a release bundle. */
export function markFontPath(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const tries = [join(here, "..", "..", "assets", "fonts", FONT_FILE), join(here, "..", "..", "..", "assets", "fonts", FONT_FILE), join(here, "assets", "fonts", FONT_FILE)];
  const found = tries.find((p) => existsSync(p));
  if (found === undefined) throw new Error(`The marking font ${FONT_FILE} is missing (looked in ${tries.join(", ")})`);
  return found;
}

/** The canvas library with the mark font registered (once). */
function loadMarks(): Promise<CanvasLib> {
  canvasLib ??= import("@napi-rs/canvas").then((lib) => {
    if (!lib.GlobalFonts.has(MARK_FONT)) lib.GlobalFonts.registerFromPath(markFontPath(), MARK_FONT);
    return lib;
  });
  return canvasLib;
}

/** Text widths in the mark font, from the canvas library. */
export async function fontMeasure(): Promise<Measure> {
  const lib = await loadMarks();
  const g = lib.createCanvas(1, 1).getContext("2d");
  return (text, px) => {
    g.font = `${px}px ${MARK_FONT}`;
    return g.measureText(text).width;
  };
}

export type AnnotateInput = Omit<OverlayInput, "width" | "height"> & {
  /** The normalised page (from `media/pages.ts`). */
  page: { path: string; width: number; height: number };
  /** Where the PNG goes. */
  out: string;
};

/** Draws the marks on the page and saves it as PNG at `out`. */
export async function annotate(i: AnnotateInput): Promise<{ path: string; width: number; height: number }> {
  const lib = await loadMarks();
  const overlay = overlaySvg({ width: i.page.width, height: i.page.height, items: i.items, score: i.score, comment: i.comment, name: i.name }, await fontMeasure());
  const page = await lib.loadImage(i.page.path);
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
  const measure = await fontMeasure();
  if (!(measure("Nhận xét ✓", 20) > 0)) throw new Error("the marking font does not measure text");
  const svg = overlaySvg({ width: 200, height: 200, items: [], score: "9,5", comment: "Ệ", name: "Minh" }, measure).svg;
  await lib.loadImage(Buffer.from(svg, "utf8"));
}
