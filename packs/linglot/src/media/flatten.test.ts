import { mkdtempSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bookPage, photoOf } from "../../test/fixtures/book-page.js";
import { drawFlat, lay, shotOf } from "./flatten.js";

let dir: string;
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "linglot-flat-"));
  for (const seed of [1, 2]) writeFileSync(join(dir, `page${seed}.jpg`), await bookPage(seed));
});
afterAll(() => rm(dir, { recursive: true, force: true }));
const pageAt = (seed: number): string => join(dir, `page${seed}.jpg`);
const NONE = { left: 0, right: 0, top: 0, bottom: 0 };

type Pixels = { w: number; h: number; at: (x: number, y: number) => [number, number, number] };
async function pixels(path: string, w: number, h: number): Promise<Pixels> {
  const c = createCanvas(w, h);
  const g = c.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.drawImage(await loadImage(path), 0, 0, w, h);
  const { data } = g.getImageData(0, 0, w, h);
  return { w, h, at: (x, y) => [data[(y * w + x) * 4]!, data[(y * w + x) * 4 + 1]!, data[(y * w + x) * 4 + 2]!] };
}
/** How alike two pictures are when laid on each other, 1: the same. A line of print out of its place counts against it. */
async function alike(a: string, b: string): Promise<number> {
  const [x, y] = [await pixels(a, 250, 354), await pixels(b, 250, 354)];
  const both = Array.from({ length: x.w * x.h }, (_, i) => [x.at(i % x.w, Math.floor(i / x.w))[1], y.at(i % x.w, Math.floor(i / x.w))[1]] as const);
  const [mx, my] = [0, 1].map((k) => both.reduce((s, v) => s + v[k]!, 0) / both.length) as [number, number];
  const [xx, yy, xy] = both.reduce(([p, q, r], [u, v]) => [p + (u - mx) ** 2, q + (v - my) ** 2, r + (u - mx) * (v - my)], [0, 0, 0]);
  return xy / Math.sqrt(xx * yy);
}
async function flat(photo: Buffer, seed = 1, around = NONE): Promise<{ path: string; width: number; height: number; share: number } | undefined> {
  const path = join(dir, `photo-${Math.random()}.jpg`);
  writeFileSync(path, photo);
  const shot = await shotOf(path);
  const laid = await lay(shot, pageAt(seed));
  if (laid === undefined) return undefined;
  const out = path.replace(".jpg", "-flat.jpg");
  return { path: out, share: laid.share, ...(await drawFlat(shot, laid, around, out)) };
}

describe("a photo of a book page pulled flat", () => {
  it.each([
    ["from the side", { tilt: [18, -28, 8] as const }],
    ["from the other side, with the page standing up at its spine", { tilt: [-20, 22, -12] as const, curl: 0.12 }],
    ["lying on its side, half in shadow", { tilt: [10, 12, 92] as const, shadow: true, close: 0.8 }],
    ["upside down", { tilt: [6, -10, 178] as const }],
  ])("comes out straight when it was taken %s", async (_, side) => {
    const got = await flat(await photoOf([{ seed: 1 }], side));
    expect(got?.share).toBeGreaterThan(0.97);
    expect(await alike(got?.path as string, pageAt(1))).toBeGreaterThan(0.8);
  }, 60_000);

  it("has no shadow left, and what is written at the edge of the paper, beside the book's own picture, is on it", async () => {
    const photo = await photoOf([{ seed: 1, writing: [{ text: "went", x: 1.01, y: 0.4 }] }], { tilt: [8, 10, 3], shadow: true });
    const got = await flat(photo, 1, { ...NONE, right: 0.1 });
    const p = await pixels(got?.path as string, 1100, 1414);
    const paper = [200, 700, 1200].flatMap((y) => [30, 510, 960].map((x) => Math.min(...p.at(x, y))));
    expect(Math.min(...paper)).toBeGreaterThan(225);
    let blue = 0;
    for (let y = 480; y < 620; y++) for (let x = 1005; x < 1100; x++) if (p.at(x, y)[2] - p.at(x, y)[0] > 60) blue++;
    expect(blue).toBeGreaterThan(60);
  }, 60_000);

  it("is only the part the photo shows when it was taken from close up", async () => {
    const got = await flat(await photoOf([{ seed: 1 }], { close: 2.6, tilt: [4, 6, 5] }));
    expect(got?.share).toBeGreaterThan(0.1);
    expect(got?.share).toBeLessThan(0.35);
  }, 60_000);

  it("is not found on a photo of another page", async () => {
    expect(await flat(await photoOf([{ seed: 2 }], { tilt: [12, 14, 4] }), 1)).toBeUndefined();
  }, 60_000);

  it("is found for each page of an open book", async () => {
    const photo = await photoOf([{ seed: 1 }, { seed: 2 }], { tilt: [14, 8, 2], curl: 0.08 });
    for (const seed of [1, 2]) {
      const got = await flat(photo, seed);
      expect(got?.share).toBeGreaterThan(0.97);
      expect(await alike(got?.path as string, pageAt(seed))).toBeGreaterThan(0.75);
    }
  }, 60_000);
});
