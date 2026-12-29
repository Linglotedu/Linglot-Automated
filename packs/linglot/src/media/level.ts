/**
 * A photo of a page from an exercise book, with its lines laid level. No clean picture tells how such a page has to lie, as `flatten.ts` has of
 * the workbook, but its own lines do: ruled, squared or only written, they all run along the page. The page is turned by how they run on the
 * whole; what is left, from a photo taken from the side or a page that curls, is measured place by place, a smooth field is laid through it,
 * and every column of the picture is moved up or down along that. Red marks are drawn straight: on a page that slopes they would stand on the
 * line above. Then the page is cut out: on it the lines are level now, on the desk and on other papers they are not.
 */
import { readFile, writeFile } from "node:fs/promises";
import type { Canvas, Image } from "@napi-rs/canvas";
import { breath, greyOf, loadCanvas } from "./flatten.js";
import type { Box } from "../domain/scoring.js";
import type { Page } from "./pages.js";
import { solved, type Grey } from "./spots.js";
import { bitmapWork } from "./turn.js";

/** The long side of the picture the lines are measured on. */
const SIDE = 1000;
/** The places that are measured, each half over the next. */
const [COLS, ROWS] = [7, 9];
/** The angles tried, in degrees. A page that leans more is one that lies on its side (`lieOf`). */
const STEEPEST = 40;
/** The page is turned when its lines lean this much on the whole. */
const LEANS = 1;
/** The angles tried once it is turned, round after round: after the last one even a page that curls is level. */
const ROUNDS = [24, 10, 6];
const radians = (deg: number): number => (deg * Math.PI) / 180;
/** How much sharper the lines must stand out at one slope than at most others to count, and how much counts in full. */
const [CLEAR, CLEAREST] = [1.3, 4.3];
/** A place that is this far off what those around it say counts for half. */
const OFF = 0.03;
/** Fewer places than this share that agree: no page with lines. */
const AGREE = 0.5;
/** Lines this level (as a slope: a degree) are left as they are. */
const LEVEL = 0.018;

/** The squares in which level lines are looked for, half over each other, in the small picture's pixels; and the slopes they are held against. */
const SQUARE = 40;
const ACROSS = [0, -0.35, -0.18, 0.18, 0.35];
/** The long side of the page that is cut out, and how much larger it is drawn at most. */
const [PAGE_SIDE, LARGER] = [2000, 2];

type Place = { x: number; y: number; slope: number; sure: number };
/** The slope of the lines anywhere on the picture (`x`, `y`: shares of it). */
type Field = (x: number, y: number) => number;
/** From which height of the picture each point of the level one is taken, in the small picture's pixels. */
type Lift = { w: number; h: number; y: Float32Array };

/** What is darker than the paper around it, as a share of that paper: neither a shadow nor the table counts for more than a pen does. */
export function inkOf({ w, h, px }: Grey): Float32Array {
  const R = 9;
  const sum = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) sum[(y + 1) * (w + 1) + x + 1] = px[y * w + x]! + sum[y * (w + 1) + x + 1]! + sum[(y + 1) * (w + 1) + x]! - sum[y * (w + 1) + x]!;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const [y0, y1] = [Math.max(0, y - R), Math.min(h, y + R + 1)];
    for (let x = 0; x < w; x++) {
      const [x0, x1] = [Math.max(0, x - R), Math.min(w, x + R + 1)];
      const paper = (sum[y1 * (w + 1) + x1]! - sum[y0 * (w + 1) + x1]! - sum[y1 * (w + 1) + x0]! + sum[y0 * (w + 1) + x0]!) / ((x1 - x0) * (y1 - y0));
      out[y * w + x] = Math.min(0.25, Math.max(0, (paper - px[y * w + x]!) / Math.max(30, paper) - 0.03));
    }
  }
  return out;
}

/** The slope at which the ink of each place falls into the sharpest lines, of all up to `most` degrees. */
function placesOf(ink: Float32Array, w: number, h: number, most: number): Place[] {
  const [bw, bh] = [Math.floor(w / 4.5), Math.floor(h / 6)];
  const turns = Array.from({ length: 2 * most + 1 }, (_, i) => [Math.cos(radians(i - most)), Math.sin(radians(i - most))] as const);
  const lean = Math.ceil((bw + bh) / 2) + 2;
  const [xs, ys, vs] = [new Float32Array(bw * bh), new Float32Array(bw * bh), new Float32Array(bw * bh)];
  const out: Place[] = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const [x0, y0] = [Math.floor(((w - bw) * c) / (COLS - 1)), Math.floor(((h - bh) * r) / (ROWS - 1))];
      let n = 0;
      let all = 0;
      for (let y = 0; y < bh; y++) {
        for (let x = 0; x < bw; x++) {
          const v = ink[(y0 + y) * w + x0 + x]!;
          if (v === 0) continue;
          xs[n] = x - bw / 2;
          ys[n] = y - bh / 2;
          vs[n++] = v;
          all += v;
        }
      }
      if (all < bw * bh * 0.002) continue;
      const sharp = turns.map(([cos, sin]) => {
        const rows = new Float64Array(2 * lean + 2);
        for (let k = 0; k < n; k++) {
          const at = ys[k]! * cos - xs[k]! * sin + lean;
          const i = Math.floor(at);
          const next = vs[k]! * (at - i);
          rows[i]! += vs[k]! - next;
          rows[i + 1]! += next;
        }
        let sum = 0;
        for (let i = 1; i < rows.length; i++) sum += (rows[i]! - rows[i - 1]!) ** 2;
        return sum;
      });
      const best = sharp.indexOf(Math.max(...sharp));
      const usual = [...sharp].sort((a, b) => a - b)[sharp.length >> 1]!;
      const [before, top, after] = [sharp[best - 1], sharp[best]!, sharp[best + 1]];
      // Between two of the angles tried: the top of the curve through the three.
      const part = before === undefined || after === undefined ? 0 : (0.5 * (before - after)) / (before - 2 * top + after - 1e-9);
      out.push({ x: (x0 + bw / 2) / w, y: (y0 + bh / 2) / h, slope: Math.tan(radians(best - most + part)), sure: top / Math.max(1e-9, usual) });
    }
  }
  return out;
}

/** How much a place counts: not at all where no slope stands out. */
const trust = (p: Place): number => Math.min(CLEAREST - CLEAR, Math.max(0, p.sure - CLEAR));
const terms = (x: number, y: number): number[] => [1, x - 0.5, y - 0.5, (x - 0.5) * (y - 0.5), (x - 0.5) ** 2, (y - 0.5) ** 2];

/** The smooth field that comes nearest to what the places say; undefined when too few of them agree. `steepest`: at the places it goes by. */
function fieldOf(places: readonly Place[]): { field: Field; steepest: number } | undefined {
  if (places.length < 8) return undefined;
  const N = 6;
  let by = new Array<number>(N).fill(0);
  const field: Field = (x, y) => terms(x, y).reduce((s, t, i) => s + t * by[i]!, 0);
  const full = places.map(trust);
  let weight = full;
  for (let round = 0; round < 12; round++) {
    const m = new Float64Array(N * (N + 1));
    for (let i = 0; i < N; i++) m[i * (N + 1) + i] = i === 0 ? 1e-6 : i < 3 ? 0.3 : 0.6;
    for (const [n, p] of places.entries()) {
      const t = terms(p.x, p.y);
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) m[i * (N + 1) + j]! += weight[n]! * t[i]! * t[j]!;
        m[i * (N + 1) + N]! += weight[n]! * t[i]! * p.slope;
      }
    }
    const got = solved(m, N);
    if (got === undefined) return undefined;
    by = [...got];
    weight = places.map((p, n) => full[n]! / (1 + ((p.slope - field(p.x, p.y)) / OFF) ** 2));
  }
  const trusted = places.filter((_, n) => weight[n]! > 0.3);
  if (trusted.length < AGREE * places.length) return undefined;
  return { field, steepest: Math.max(...trusted.map((p) => Math.abs(field(p.x, p.y)))) };
}

/** Follows the lines from the middle of the picture to both sides. All of the picture stays on it: it grows as much as its corners need. */
function liftOf(field: Field, { w, h }: Grey): Lift {
  const mid = w >> 1;
  const slope = (x: number, y: number): number => field(x / w, Math.min(1, Math.max(0, y / h)));
  const atMid = (from: number, y0: number): number => {
    const step = Math.sign(mid - from);
    let y = y0;
    for (let x = from; x !== mid; x += step) y += slope(x, y) * step;
    return y;
  };
  const top = Math.floor(Math.min(0, atMid(0, 0), atMid(w - 1, 0)));
  const high = Math.ceil(Math.max(h, atMid(0, h), atMid(w - 1, h))) - top;
  const y = new Float32Array(w * high);
  for (let j = 0; j < high; j++) {
    y[j * w + mid] = j + top;
    for (let x = mid + 1; x < w; x++) y[j * w + x] = y[j * w + x - 1]! + slope(x - 0.5, y[j * w + x - 1]!);
    for (let x = mid - 1; x >= 0; x--) y[j * w + x] = y[j * w + x + 1]! - slope(x + 0.5, y[j * w + x + 1]!);
  }
  return { w, h: high, y };
}

/** What `px` (one column under another, `h` high) holds at the height `y`; `none` above and below it. */
function between(px: ArrayLike<number>, w: number, h: number, x: number, y: number, none: number): number {
  const row = Math.floor(y);
  if (row < 0 || row + 1 >= h) return none;
  const at = row * w + x;
  return px[at]! * (1 - y + row) + px[at + w]! * (y - row);
}

/** The picture as `lift` moves it. */
function lifted({ w, h, px }: Grey, lift: Lift): Grey {
  const out = new Uint8Array(w * lift.h);
  for (let i = 0; i < out.length; i++) out[i] = between(px, w, h, i % w, lift.y[i]!, 255);
  return { w, h: lift.h, px: out };
}
/** One move after another, as one. */
const after = (first: Lift, then: Lift): Lift => ({ ...then, y: then.y.map((y, i) => between(first.y, first.w, first.h, i % then.w, y, -1e6)) });

/** How the lines of the page lean on the whole, in degrees: half of what is seen says more, half says less. */
function leanOf(places: readonly Place[]): number {
  const all = places.map((p) => ({ deg: (Math.atan(p.slope) * 180) / Math.PI, n: trust(p) })).filter((p) => p.n > 0).sort((a, b) => a.deg - b.deg);
  let left = all.reduce((s, p) => s + p.n, 0) / 2;
  return all.find((p) => (left -= p.n) <= 0)?.deg ?? 0;
}

/** The picture turned back by `deg`, on white paper as large as its corners need. */
function turnedBack(lib: Awaited<ReturnType<typeof loadCanvas>>, img: Image, deg: number): Canvas {
  const [cos, sin] = [Math.abs(Math.cos(radians(deg))), Math.abs(Math.sin(radians(deg)))];
  const c = lib.createCanvas(Math.round(img.width * cos + img.height * sin), Math.round(img.width * sin + img.height * cos));
  const g = c.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, c.width, c.height);
  g.translate(c.width / 2, c.height / 2);
  g.rotate(-radians(deg));
  g.drawImage(img, -img.width / 2, -img.height / 2);
  return c;
}

/** The page with its lines level, in a new file beside it; the page itself when they are, or when there are none to go by. The hash stays the sent picture's. */
async function levelNow(page: Page): Promise<Page> {
  const lib = await loadCanvas();
  const img = await lib.loadImage(await readFile(page.path));
  const small = greyOf(lib, img, SIDE / 2);
  const lean = leanOf(placesOf(inkOf(small), small.w, small.h, STEEPEST));
  await breath();
  const by = Math.abs(lean) < LEANS ? 0 : lean;
  const turned = turnedBack(lib, img, by);
  const grey = greyOf(lib, turned, SIDE);
  let lift: Lift | undefined;
  for (const most of ROUNDS) {
    const now = lift === undefined ? grey : lifted(grey, lift);
    const got = fieldOf(placesOf(inkOf(now), now.w, now.h, most));
    // No lines that agree with each other: nothing to go by, and the page stays as it was sent.
    if (got === undefined && lift === undefined) return page;
    if (got === undefined || got.steepest < LEVEL) break;
    const next = liftOf(got.field, now);
    lift = lift === undefined ? next : after(lift, next);
    await breath();
  }
  if (lift === undefined && by === 0) return page;

  const [W, H] = [turned.width, turned.height];
  const { data: old } = turned.getContext("2d").getImageData(0, 0, W, H);
  const [kx, ky] = [grey.w / W, grey.h / H];
  const high = lift === undefined ? H : Math.floor(lift.h / ky);
  const to = lib.createCanvas(W, high);
  const g = to.getContext("2d");
  const data = g.createImageData(W, high);
  data.data.fill(255);
  for (let y = 0; y < high; y++) {
    if (y % 400 === 0) await breath();
    for (let x = 0; x < W; x++) {
      const sy = lift === undefined ? y : heightAt(lift, x * kx, y * ky) / ky;
      const row = Math.floor(sy);
      if (row < 0 || row + 1 >= H) continue;
      const p = (row * W + x) * 4;
      const q = (y * W + x) * 4;
      const part = sy - row;
      for (let c = 0; c < 3; c++) data.data[q + c] = old[p + c]! * (1 - part) + old[p + W * 4 + c]! * part;
    }
  }
  g.putImageData(data, 0, 0);
  await breath();
  const [cos, sin] = [Math.cos(radians(by)), Math.sin(radians(by))];
  const part = pageOn(lift === undefined ? grey : lifted(grey, lift), (x, y) => {
    const [u, v] = [x - grey.w / 2, (lift === undefined ? y : lift.y[y * lift.w + x]!) - grey.h / 2];
    return Math.abs(u * cos - v * sin) < (img.width * kx) / 2 && Math.abs(u * sin + v * cos) < (img.height * ky) / 2;
  });
  const [x0, y0, w, h] = [part.x * W, part.y * high, part.w * W, part.h * high];
  const k = Math.min(LARGER, PAGE_SIDE / Math.max(w, h));
  const out = lib.createCanvas(Math.round(w * k), Math.round(h * k));
  const o = out.getContext("2d");
  o.imageSmoothingQuality = "high";
  o.drawImage(to, x0, y0, w, h, 0, 0, out.width, out.height);
  const path = page.path.replace(/\.\w+$/u, "-level.jpg");
  await writeFile(path, await out.encode("jpeg", 90));
  return { ...page, path, width: out.width, height: out.height };
}
export const level = bitmapWork(levelNow);

/**
 * The part of the level picture (shares of it) that is the page: where level lines stand close together, and all paper joined to that. Lines
 * alone would cut off what is written where they are faint; with the paper too much may stay, never too little. All of the picture where no
 * such part is found. `shown`: what of it the photo shows.
 */
function pageOn(level: Grey, shown: (x: number, y: number) => boolean): Box {
  const { w, h } = level;
  const ink = inkOf(level);
  const half = SQUARE / 2;
  const [cols, rows] = [Math.max(0, Math.floor((w - SQUARE) / half) + 1), Math.max(0, Math.floor((h - SQUARE) / half) + 1)];
  const lined = new Uint8Array(cols * rows);
  const light = new Uint8Array(cols * rows);
  for (let i = 0; i < lined.length; i++) {
    const [x0, y0] = [(i % cols) * half, Math.floor(i / cols) * half];
    if (!shown(x0 + half, y0 + half)) continue;
    const sums = ACROSS.map(() => new Float64Array(2 * SQUARE + 1));
    const bright: number[] = [];
    for (let y = 0; y < SQUARE; y++) {
      for (let x = 0; x < SQUARE; x++) {
        const at = (y0 + y) * w + x0 + x;
        if (((x | y) & 3) === 0) bright.push(level.px[at]!);
        if (ink[at] !== 0) for (let n = 0; n < sums.length; n++) sums[n]![Math.round(y - ACROSS[n]! * (x - half)) + half]! += ink[at]!;
      }
    }
    light[i] = bright.sort((p, q) => p - q)[Math.floor(bright.length * 0.75)]!;
    const [flat, ...sloping] = sums.map((p) => p.reduce((s, v, n) => s + (v - (p[n - 1] ?? 0)) ** 2, 0));
    lined[i] = flat! > 2 * Math.max(...sloping) ? 1 : 0;
  }
  const around = (i: number, far: number): number[] => {
    const [c, r] = [i % cols, Math.floor(i / cols)];
    const out: number[] = [];
    for (let y = Math.max(0, r - far); y <= Math.min(rows - 1, r + far); y++) for (let x = Math.max(0, c - far); x <= Math.min(cols - 1, c + far); x++) out.push(y * cols + x);
    return out;
  };
  const patch = (from: number, seen: Uint8Array, on: (i: number) => boolean): number[] => {
    const out = [from];
    seen[from] = 1;
    for (const at of out) {
      for (const next of around(at, 1)) {
        if (seen[next] === 1 || !on(next)) continue;
        seen[next] = 1;
        out.push(next);
      }
    }
    return out;
  };
  const close = lined.map((v, i) => (v === 1 && around(i, 2).filter((j) => lined[j] === 1).length >= 18 ? 1 : 0));
  const seen = new Uint8Array(lined.length);
  let core: number[] = [];
  close.forEach((v, i) => {
    if (v === 0 || seen[i] === 1) return;
    const one = patch(i, seen, (j) => close[j] === 1);
    if (one.length > core.length) core = one;
  });
  if (core.length < 0.05 * lined.length) return { x: 0, y: 0, w: 1, h: 1 };
  const paper = 0.7 * core.map((i) => light[i]!).sort((p, q) => p - q)[core.length >> 1]!;
  const page = patch(core[0]!, new Uint8Array(lined.length), (i) => close[i] === 1 || light[i]! >= paper);
  const [xs, ys] = [page.map((i) => (i % cols) * half), page.map((i) => Math.floor(i / cols) * half)];
  const [x0, y0] = [Math.max(0, Math.min(...xs) - half), Math.max(0, Math.min(...ys) - half)];
  const [x1, y1] = [Math.min(w, Math.max(...xs) + SQUARE + half), Math.min(h, Math.max(...ys) + SQUARE + half)];
  return { x: x0 / w, y: y0 / h, w: (x1 - x0) / w, h: (y1 - y0) / h };
}

/** The height a point of the level picture is taken from, between the four nearest that are known. */
function heightAt({ w, h, y }: Lift, u: number, v: number): number {
  const x = Math.min(w - 1.001, u);
  const j = Math.min(h - 1.001, v);
  const i = Math.floor(x);
  const a = x - i;
  const row = Math.floor(j);
  const b = j - row;
  const at = row * w + i;
  return (y[at]! * (1 - a) + y[at + 1]! * a) * (1 - b) + (y[at + w]! * (1 - a) + y[at + w + 1]! * a) * b;
}
