/**
 * A photo of a workbook page, pulled flat onto the clean picture he keeps of that page: turned, squared, its curl smoothed out, cut at the
 * page's edges, and its shadows gone. Students take their photos from the side, from far away or of a book that will not lie flat; read
 * and marked is then always the same straight page. The clean page is what tells how it has to lie: first its spots (`spots.ts`) give the
 * side the photo was taken from, then block after block of its print is found again near where it should be, and that is the curl.
 */
import { readFile, writeFile } from "node:fs/promises";
import type { Canvas, Image } from "@napi-rs/canvas";
import { backOf, seen, smaller, solved, spotsOf, viewOf, evened, type Grey, type Spots, type View } from "./spots.js";
import { bitmapWork } from "./turn.js";

type CanvasLib = typeof import("@napi-rs/canvas");
let canvasLib: Promise<CanvasLib> | undefined;
export const loadCanvas = (): Promise<CanvasLib> => (canvasLib ??= import("@napi-rs/canvas"));
/** The arithmetic runs in steps of a second at most, and everything else has its turn between them. */
export const breath = (): Promise<void> => new Promise((r) => setImmediate(r));

/** The long side of the pictures on which spots are looked for; the page is measured in these units too. */
const SIDE = 1200;
/** A photo from close up shows the print two or three times larger: it is looked at smaller too. */
const CLOSE_UP = 2.4;
/** The long side of a flat page. */
const FLAT_SIDE = 2000;
/** The long side a photo is drawn from at most: a larger one only takes room. */
const SOURCE_SIDE = 3200;
/** The print of the right page is found again at 0.6 and more, that of another page of the same book at 0.25 at most. */
const SURE = 0.45;
/** The same half-way, on a small picture. */
const HOPE = 0.3;

/** How far each place of the page lies from where the view alone puts it: a net over the page, in its units. */
type Net = { cols: number; rows: number; dx: Float64Array; dy: Float64Array };
const COLS = 12;
const ROWS = 15;

/** A clean page to be looked for. */
type Clean = { w: number; h: number; spots: Spots };
/** A photo, ready to be looked at. */
export type Shot = { path: string; w: number; h: number; grey: Grey; spots: Spots; close: Spots };
/** A clean page on a photo: `share` is how much of the page the photo shows, `covers` how much of the photo it takes up. */
export type Laid = { page: Grey; back: View; net: Net; share: number; covers: number };
/** How much more than the clean page is drawn on each side, as a share of it: the paper is wider than the book's picture, and students write to its edge. */
export type Around = { left: number; right: number; top: number; bottom: number };

/** Between which two of `n` knots `t` lies: the first one, and how far it is to the next as the fraction. */
const between = (t: number, n: number): number => Math.min(n - 1.000001, Math.max(0, t));

/** The page as the photo shows it, `k` pixels to a unit; `inside`: what of it is on the photo at all. */
function drawn(photo: Grey, back: View, net: Net | undefined, page: { w: number; h: number }, k: number): { grey: Grey; inside: Uint8Array } {
  const [w, h] = [Math.round(page.w * k), Math.round(page.h * k)];
  const px = new Uint8Array(w * h);
  const inside = new Uint8Array(w * h);
  walk(back, net, page, { x0: 0, y0: 0, w, h, k }, (at, x, y) => {
    const i = Math.floor(x - 0.5);
    const j = Math.floor(y - 0.5);
    if (i < 0 || j < 0 || i + 1 >= photo.w || j + 1 >= photo.h) return;
    const a = x - 0.5 - i;
    const b = y - 0.5 - j;
    const p = j * photo.w + i;
    px[at] = (photo.px[p]! * (1 - a) + photo.px[p + 1]! * a) * (1 - b) + (photo.px[p + photo.w]! * (1 - a) + photo.px[p + photo.w + 1]! * a) * b + 0.5;
    inside[at] = 1;
  });
  return { grey: { w, h, px }, inside };
}

/** Goes over a part of the page pixel by pixel (`k` to a unit, from `x0`, `y0`) and says where on the photo each one is. */
export function walk(back: View, net: Net | undefined, page: { w: number; h: number }, part: { x0: number; y0: number; w: number; h: number; k: number }, at: (i: number, x: number, y: number) => void): void {
  const [b0, b1, b2, b3, b4, b5, b6, b7, b8] = back as [number, number, number, number, number, number, number, number, number];
  const [across, down] = [new Float64Array(COLS), new Float64Array(COLS)];
  for (let y = 0; y < part.h; y++) {
    const Y = part.y0 + (y + 0.5) / part.k;
    if (net !== undefined) {
      const t = between((Y / page.h) * (ROWS - 1), ROWS);
      const r = Math.floor(t) * COLS;
      for (let c = 0; c < COLS; c++) {
        across[c] = net.dx[r + c]! + (net.dx[r + COLS + c]! - net.dx[r + c]!) * (t % 1);
        down[c] = net.dy[r + c]! + (net.dy[r + COLS + c]! - net.dy[r + c]!) * (t % 1);
      }
    }
    for (let x = 0; x < part.w; x++) {
      const X = part.x0 + (x + 0.5) / part.k;
      const t = between((X / page.w) * (COLS - 1), COLS);
      const c = Math.floor(t);
      const u = X + across[c]! + (across[c + 1]! - across[c]!) * (t - c);
      const v = Y + down[c]! + (down[c + 1]! - down[c]!) * (t - c);
      const d = b6 * u + b7 * v + b8;
      at(y * part.w + x, (b0 * u + b1 * v + b2) / d, (b3 * u + b4 * v + b5) / d);
    }
  }
}

/** Where on the photo a place of the clean page is (`x`, `y`: shares of the page), in shares of the photo. */
export function placeOn({ page, back, net }: Pick<Laid, "page" | "back" | "net">, photo: { w: number; h: number }, x: number, y: number): readonly [number, number] {
  let at: readonly [number, number] = [x, y];
  walk(back, net, page, { x0: x * page.w - 0.5, y0: y * page.h - 0.5, w: 1, h: 1, k: 1 }, (_, u, v) => (at = [u / photo.w, v / photo.h]));
  return at;
}

type Found = { x: number; y: number; dx: number; dy: number; like: number; sure: number };

/** A block held against a place of the picture: small, as it runs a hundred thousand times. */
function product(block: Int32Array, px: Uint8Array, from: number, w: number, size: number): number {
  let sum = 0;
  let at = from;
  for (let j = 0, q = 0; j < size; j++, at += w) for (let i = 0; i < size; i++, q++) sum = (sum + Math.imul(block[q]!, px[at + i]!)) | 0;
  return sum;
}

/** Sums over any rectangle in four steps. */
function sums(g: Grey, square: boolean): Float64Array {
  const w = g.w + 1;
  const s = new Float64Array(w * (g.h + 1));
  for (let y = 0; y < g.h; y++) {
    let line = 0;
    for (let x = 0; x < g.w; x++) {
      const v = g.px[y * g.w + x]!;
      line += square ? v * v : v;
      s[(y + 1) * w + x + 1] = s[y * w + x + 1]! + line;
    }
  }
  return s;
}

/**
 * Each block of the clean page with print on it, looked for on the photo's page within `reach` pixels of its place: how far off it lies
 * (pixels), how alike the two are there (`like`, 1: the same), and by how much no other place is as good (`sure`).
 */
function blocksOf(page: Grey, photo: { grey: Grey; inside: Uint8Array }, size: number, step: number, reach: number): Found[] {
  const g = photo.grey;
  const [mine, theirs] = [page.px, g.px];
  const [sum, sum2, of] = [sums(g, false), sums(g, true), size * size];
  const covered = sums({ w: g.w, h: g.h, px: photo.inside }, false);
  const over = (s: Float64Array, x: number, y: number): number => s[(y + size) * (g.w + 1) + x + size]! - s[y * (g.w + 1) + x + size]! - s[(y + size) * (g.w + 1) + x]! + s[y * (g.w + 1) + x]!;
  const block = new Int32Array(of);
  const out: Found[] = [];
  for (let y = reach; y + size + reach <= g.h; y += step) {
    for (let x = reach; x + size + reach <= g.w; x += step) {
      if (over(covered, x, y) < of) continue;
      let mean = 0;
      for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) mean += mine[(y + j) * g.w + x + i]!;
      mean = Math.round(mean / of);
      let power = 0;
      for (let j = 0; j < size; j++) {
        for (let i = 0; i < size; i++) {
          const v = mine[(y + j) * g.w + x + i]! - mean;
          block[j * size + i] = v;
          power += v * v;
        }
      }
      // Nothing printed here.
      if (power < 150 * of) continue;
      const like = new Float32Array((2 * reach + 1) ** 2);
      let best = 0;
      for (let dy = -reach, n = 0; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++, n++) {
          const s = over(sum, x + dx, y + dy);
          const spread = over(sum2, x + dx, y + dy) - (s * s) / of;
          if (spread < 20 * of) continue;
          like[n] = product(block, theirs, (y + dy) * g.w + x + dx, g.w, size) / Math.sqrt(power * spread);
          if (like[n]! > like[best]!) best = n;
        }
      }
      const wide = 2 * reach + 1;
      const [bx, by] = [best % wide, Math.floor(best / wide)];
      let second = 0;
      for (let n = 0; n < like.length; n++) if (Math.max(Math.abs((n % wide) - bx), Math.abs(Math.floor(n / wide) - by)) > 2) second = Math.max(second, like[n]!);
      // Between the pixels: the top of a curve through the best and its two neighbours.
      const top = (n: number, d: number, inner: boolean): number => {
        if (!inner) return 0;
        const [a, b, c] = [like[n - d]!, like[n]!, like[n + d]!];
        return a - 2 * b + c < 0 ? Math.max(-0.5, Math.min(0.5, (a - c) / (2 * (a - 2 * b + c)))) : 0;
      };
      out.push({
        x: x + size / 2, y: y + size / 2, like: like[best]!, sure: reach > 2 ? like[best]! - second : 1,
        dx: bx - reach + top(best, 1, bx > 0 && bx < wide - 1), dy: by - reach + top(best, wide, by > 0 && by < wide - 1),
      });
    }
  }
  return out;
}

/** The smooth net that comes nearest to what the blocks say; a block that disagrees with all around it counts for little. */
function netThrough(found: readonly Found[], page: { w: number; h: number }, stiff: number): Net {
  const n = COLS * ROWS;
  const at = found.map((f) => {
    const [x, y] = [between((f.x / page.w) * (COLS - 1), COLS), between((f.y / page.h) * (ROWS - 1), ROWS)];
    const [fx, fy, k] = [x % 1, y % 1, Math.floor(y) * COLS + Math.floor(x)];
    return [[k, (1 - fx) * (1 - fy)], [k + 1, fx * (1 - fy)], [k + COLS, (1 - fx) * fy], [k + COLS + 1, fx * fy]] as const;
  });
  // The net bends evenly: the middle of three knots in a row lies between the other two.
  const even: (readonly (readonly [number, number])[])[] = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const k = r * COLS + c;
      if (c > 0 && c < COLS - 1) even.push([[k - 1, stiff], [k, -2 * stiff], [k + 1, stiff]]);
      if (r > 0 && r < ROWS - 1) even.push([[k - COLS, stiff], [k, -2 * stiff], [k + COLS, stiff]]);
      if (c > 0) even.push([[k - 1, 0.04], [k, -0.04]]);
      if (r > 0) even.push([[k - COLS, 0.04], [k, -0.04]]);
      even.push([[k, 0.003]]);
    }
  }
  const base = new Float64Array(n * n);
  for (const row of even) for (const [i, a] of row) for (const [j, b] of row) base[i * n + j]! += a * b;
  let weights = found.map((f) => f.like * f.like);
  let net: Net = { cols: COLS, rows: ROWS, dx: new Float64Array(n), dy: new Float64Array(n) };
  for (let round = 0; round < 4; round++) {
    const m = Float64Array.from(base);
    const [rx, ry] = [new Float64Array(n), new Float64Array(n)];
    at.forEach((row, p) => {
      const w = weights[p]!;
      for (const [i, a] of row) {
        rx[i]! += w * a * found[p]!.dx;
        ry[i]! += w * a * found[p]!.dy;
        for (const [j, b] of row) m[i * n + j]! += w * a * b;
      }
    });
    const solve = (right: Float64Array): Float64Array => {
      const full = new Float64Array(n * (n + 1));
      for (let i = 0; i < n; i++) {
        full.set(m.subarray(i * n, (i + 1) * n), i * (n + 1));
        full[i * (n + 1) + n] = right[i]!;
      }
      return solved(full, n) ?? new Float64Array(n);
    };
    net = { cols: COLS, rows: ROWS, dx: solve(rx), dy: solve(ry) };
    const off = at.map((row, p) => Math.hypot(row.reduce((s, [i, a]) => s + a * net.dx[i]!, 0) - found[p]!.dx, row.reduce((s, [i, a]) => s + a * net.dy[i]!, 0) - found[p]!.dy));
    const usual = Math.max(1.5, 2.5 * ([...off].sort((a, b) => a - b)[Math.floor(off.length / 2)] ?? 0));
    weights = found.map((f, p) => (f.like * f.like) / (1 + (off[p]! / usual) ** 2) ** 2);
  }
  return net;
}

const added = (a: Net, b: Net): Net => ({ ...a, dx: a.dx.map((v, i) => v + b.dx[i]!), dy: a.dy.map((v, i) => v + b.dy[i]!) });
const FLAT: Net = { cols: COLS, rows: ROWS, dx: new Float64Array(COLS * ROWS), dy: new Float64Array(COLS * ROWS) };

/** How well the print of the page is found at its places, 1: the same picture. */
function fitOf(page: Grey, photo: { grey: Grey; inside: Uint8Array }, size: number): number {
  const found = blocksOf(page, photo, size, 20, 0);
  return found.length === 0 ? 0 : found.reduce((s, f) => s + Math.max(0, f.like), 0) / found.length;
}

/** How much of the photo the page takes up. */
function coverOf(view: View, shot: Shot, page: { w: number; h: number }): number {
  const n = 24;
  let on = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const [x, y] = seen(view, ((i + 0.5) / n) * shot.w, ((j + 0.5) / n) * shot.h);
      if (x >= 0 && y >= 0 && x <= page.w && y <= page.h) on++;
    }
  }
  return on / (n * n);
}

/** Where a page of the book lies on the photo; undefined when the photo shows another page, or too little of this one. */
async function layNow(shot: Shot, path: string): Promise<Laid | undefined> {
  const clean = await cleanOf(path);
  await breath();
  const first = viewOf(shot.spots, clean.spots, SIDE);
  const near = first !== undefined && first.n >= 40 ? undefined : viewOf(shot.close, clean.spots, SIDE);
  const got = (near?.n ?? 0) > (first?.n ?? 0) ? near : first;
  if (got === undefined || got.n < 9) return undefined;
  const page = await greyAt(path);
  const back = backOf(got.view);
  let net = FLAT;
  // From coarse to fine: far off first, on a small picture, then to the pixel.
  for (const [k, size, step, reach, stiff] of [[0.42, 28, 24, 11, 0.8], [0.42, 28, 20, 5, 0.5], [0.8, 36, 30, 4, 0.35], [0.8, 36, 30, 2, 0.35]] as const) {
    await breath();
    const small = smaller(page, 1 / k);
    const scale = small.w / page.w;
    // Print as large on the photo as on the page, or its lines break up.
    const [mx, my] = seen(back, page.w / 2, page.h / 2);
    const [nx, ny] = seen(back, page.w / 2 + 10, page.h / 2);
    const photo = smaller(shot.grey, Math.max(1, Math.hypot(nx - mx, ny - my) / 10 / scale));
    const [sx, sy] = [photo.w / shot.w, photo.h / shot.h];
    const there: View = [back[0]! * sx, back[1]! * sx, back[2]! * sx, back[3]! * sy, back[4]! * sy, back[5]! * sy, back[6]!, back[7]!, back[8]!];
    const now = drawn(photo, there, net, page, scale);
    if (reach === 5 && fitOf(small, now, size) < HOPE) return undefined;
    const found = blocksOf(small, now, size, step, reach);
    const good = found.map((f) => ({ ...f, x: f.x / scale, y: f.y / scale, dx: f.dx / scale, dy: f.dy / scale })).filter((f) => f.like > 0.35 && f.sure > 0.04);
    if (good.length < 6) return undefined;
    net = added(net, netThrough(good, page, stiff));
  }
  const photo = drawn(shot.grey, back, net, page, 0.5);
  if (fitOf(smaller(page, 2), photo, 24) < SURE) return undefined;
  return { page, back, net, share: photo.inside.reduce((s, v) => s + v, 0) / photo.inside.length, covers: coverOf(got.view, shot, page) };
}
export const lay = bitmapWork(layNow);

// --- pictures ------------------------------------------------------------------------------------------------------------------------

/** The grey copy of a picture whose long side is `side`. */
/** `darkest`: each pixel as dark as its darkest colour, where yellow ink is as black as black. */
export function greyOf(lib: CanvasLib, src: Image | Canvas, side: number, darkest = false): Grey {
  const k = side / Math.max(src.width, src.height);
  const [w, h] = [Math.max(1, Math.round(src.width * k)), Math.max(1, Math.round(src.height * k))];
  const c = lib.createCanvas(w, h);
  const g = c.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, w, h);
  g.drawImage(src, 0, 0, w, h);
  const rgba = g.getImageData(0, 0, w, h).data;
  const px = new Uint8Array(w * h);
  if (darkest) for (let i = 0; i < px.length; i++) px[i] = Math.min(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!);
  else for (let i = 0; i < px.length; i++) px[i] = (rgba[i * 4]! * 299 + rgba[i * 4 + 1]! * 587 + rgba[i * 4 + 2]! * 114) / 1000;
  return { w, h, px };
}

const greyAt = async (path: string, darkest = false): Promise<Grey> => {
  const lib = await loadCanvas();
  return greyOf(lib, await lib.loadImage(await readFile(path)), SIDE, darkest);
};
/** The evened copy of a picture by its darkest colours, as large as that of `shotOf`. */
export const coloursOf = async (path: string): Promise<Grey> => evened(await greyAt(path, true));

/** The clean pages looked for lately: a class's photos of a week all show the same few. */
const cleans = new Map<string, Clean>();
const CLEANS = 120;

async function cleanOf(path: string): Promise<Clean> {
  const had = cleans.get(path);
  if (had !== undefined) return had;
  const grey = await greyAt(path);
  const clean = { w: grey.w, h: grey.h, spots: spotsOf(evened(grey)) };
  if (cleans.size >= CLEANS) cleans.delete(cleans.keys().next().value as string);
  cleans.set(path, clean);
  return clean;
}

async function shotOfNow(path: string): Promise<Shot> {
  const grey = evened(await greyAt(path));
  await breath();
  const small = smaller(grey, CLOSE_UP);
  const close = spotsOf(small, 1200);
  return { path, w: grey.w, h: grey.h, grey, spots: spotsOf(grey), close: { ...close, x: close.x.map((x) => (x * grey.w) / small.w), y: close.y.map((y) => (y * grey.h) / small.h), size: close.size.map((s) => s * CLOSE_UP) } };
}
export const shotOf = bitmapWork(shotOfNow);

/**
 * How bright the paper is, place by place and colour by colour, from the pixels that are blank on the clean page: what is darker there is a
 * shadow, or something the student wrote. A square with a photo or a dark box on it takes after its neighbours.
 */
function paperOf(rgb: Uint8ClampedArray, w: number, h: number, blank: Uint8Array, tile: number): { cols: number; rows: number; light: Float32Array } {
  const [cols, rows] = [Math.ceil(w / tile), Math.ceil(h / tile)];
  const light = new Float32Array(cols * rows * 3).fill(NaN);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const count = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)] as const;
      let n = 0;
      for (let y = r * tile; y < Math.min(h, (r + 1) * tile); y += 2) {
        for (let x = c * tile; x < Math.min(w, (c + 1) * tile); x += 2) {
          const i = y * w + x;
          if (blank[i] === 0) continue;
          for (let k = 0; k < 3; k++) count[k]![rgb[i * 4 + k]!]!++;
          n++;
        }
      }
      if (n < 0.06 * (tile / 2) ** 2) continue;
      for (let k = 0; k < 3; k++) {
        let [sum, v] = [0, 255];
        for (; v > 0; v--) if ((sum += count[k]![v]!) >= 0.35 * n) break;
        light[(r * cols + c) * 3 + k] = v;
      }
    }
  }
  // Squares without paper take the mean of those around them, from the edge inwards.
  for (let round = 0; round < cols + rows && light.some((v) => Number.isNaN(v)); round++) {
    const was = Float32Array.from(light);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        for (let k = 0; k < 3; k++) {
          const at = (r * cols + c) * 3 + k;
          if (!Number.isNaN(was[at]!)) continue;
          const around = [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]].flatMap(([y, x]) => (y! >= 0 && y! < rows && x! >= 0 && x! < cols && !Number.isNaN(was[(y! * cols + x!) * 3 + k]!) ? [was[(y! * cols + x!) * 3 + k]!] : []));
          if (around.length > 0) light[at] = around.reduce((s, v) => s + v, 0) / around.length;
        }
      }
    }
  }
  return { cols, rows, light };
}

/** The page as the photo shows it, flat, into a file. Of a page that is only partly on the photo, that part. */
async function drawFlatNow(shot: Shot, { page, back, net }: Laid, around: Around, out: string): Promise<{ width: number; height: number }> {
  const lib = await loadCanvas();
  await breath();
  // The part of the page, and of the paper around it, that the photo shows.
  const frame = { x0: -around.left * page.w, y0: -around.top * page.h, w: Math.ceil((1 + around.left + around.right) * page.w * 0.1), h: Math.ceil((1 + around.top + around.bottom) * page.h * 0.1), k: 0.1 };
  let [x0, y0, x1, y1] = [frame.w, frame.h, 0, 0];
  walk(back, net, page, frame, (at, x, y) => {
    if (x < 0 || y < 0 || x > shot.w || y > shot.h) return;
    const [i, j] = [at % frame.w, Math.floor(at / frame.w)];
    [x0, y0, x1, y1] = [Math.min(x0, i), Math.min(y0, j), Math.max(x1, i + 1), Math.max(y1, j + 1)];
  });
  const [left, top, wide, high] = [frame.x0 + x0 / frame.k, frame.y0 + y0 / frame.k, (x1 - x0) / frame.k, (y1 - y0) / frame.k];
  const k = FLAT_SIDE / Math.max(wide, high, 0.45 * page.h);
  const [w, h] = [Math.round(wide * k), Math.round(high * k)];

  const img = await lib.loadImage(await readFile(shot.path));
  const less = Math.min(1, SOURCE_SIDE / Math.max(img.width, img.height));
  const [W, H] = [Math.round(img.width * less), Math.round(img.height * less)];
  const source = lib.createCanvas(W, H);
  const s = source.getContext("2d");
  s.imageSmoothingQuality = "high";
  s.fillStyle = "#ffffff";
  s.fillRect(0, 0, W, H);
  s.drawImage(img, 0, 0, W, H);
  const [fx, fy] = [W / shot.w, H / shot.h];
  const from = s.getImageData(0, 0, W, H).data;
  const canvas = lib.createCanvas(w, h);
  const g = canvas.getContext("2d");
  const data = g.createImageData(w, h);
  const to = data.data;
  to.fill(255);
  const inside = new Uint8Array(w * h);
  walk(back, net, page, { x0: left, y0: top, w, h, k }, (at, sx, sy) => {
    const x = sx * fx - 0.5;
    const y = sy * fy - 0.5;
    const i = Math.floor(x);
    const j = Math.floor(y);
    if (i < 0 || j < 0 || i + 1 >= W || j + 1 >= H) return;
    const a = x - i;
    const b = y - j;
    const p = (j * W + i) * 4;
    const q = at * 4;
    const below = p + W * 4;
    for (let c = 0; c < 3; c++) to[q + c] = (from[p + c]! * (1 - a) + from[p + 4 + c]! * a) * (1 - b) + (from[below + c]! * (1 - a) + from[below + 4 + c]! * a) * b;
    inside[at] = 1;
  });
  await breath();

  // The clean page under each pixel; outside of it there is nothing to go by.
  const under = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const py = Math.floor(top + (y + 0.5) / k);
    if (py < 0 || py >= page.h) continue;
    for (let x = 0; x < w; x++) {
      const px = Math.floor(left + (x + 0.5) / k);
      if (px >= 0 && px < page.w && inside[y * w + x] === 1) under[y * w + x] = Math.max(1, page.px[py * page.w + px]!);
    }
  }
  // The light, measured where the page itself is blank.
  const blank = under.map((v) => (v >= 236 ? 1 : 0));
  const tile = 24;
  const { cols, rows, light } = paperOf(to, w, h, blank, tile);
  const line = new Float32Array(cols * 3);
  for (let y = 0; y < h; y++) {
    const t = Math.min(rows - 1, Math.max(0, (y + 0.5) / tile - 0.5));
    const [r, below] = [Math.floor(t) * cols * 3, Math.min(rows - 1, Math.floor(t) + 1) * cols * 3];
    for (let i = 0; i < line.length; i++) line[i] = light[r + i]! + (light[below + i]! - light[r + i]!) * (t % 1);
    for (let x = 0; x < w; x++) {
      const at = y * w + x;
      if (inside[at] === 0) continue;
      const u = Math.min(cols - 1, Math.max(0, (x + 0.5) / tile - 0.5));
      const c = Math.floor(u);
      const c1 = Math.min(cols - 1, c + 1);
      for (let n = 0; n < 3; n++) {
        const v = line[c * 3 + n]! + (line[c1 * 3 + n]! - line[c * 3 + n]!) * (u - c);
        to[at * 4 + n] = (to[at * 4 + n]! * 250) / (v > 50 ? v : Number.isNaN(v) ? 250 : 50);
      }
    }
  }
  // A pale photo gets its black back, as dark as print is.
  const dark = new Uint32Array(256);
  let print = 0;
  for (let at = 0; at < under.length; at += 3) {
    if (under[at] === 0 || under[at]! > 90) continue;
    dark[(to[at * 4]! + 2 * to[at * 4 + 1]! + to[at * 4 + 2]!) >> 2]!++;
    print++;
  }
  let black = 0;
  for (let sum = 0; black < 255 && (sum += dark[black]!) < 0.25 * print; ) black++;
  const more = print < 400 ? 1 : Math.min(2.2, 215 / Math.max(1, 250 - black));
  if (more > 1) for (let i = 0; i < to.length; i++) if ((i & 3) !== 3) to[i] = 250 - (250 - to[i]!) * more;
  g.putImageData(data, 0, 0);
  await writeFile(out, await canvas.encode("jpeg", 90));
  return { width: w, height: h };
}
export const drawFlat = bitmapWork(drawFlatNow);
