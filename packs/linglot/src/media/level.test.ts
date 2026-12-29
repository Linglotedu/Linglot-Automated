import { mkdtempSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { photoOf } from "../../test/fixtures/book-page.js";
import { level } from "./level.js";
import type { Page } from "./pages.js";

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "linglot-level-"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

const HEIGHTS = [0.13, 0.35, 0.6, 0.87];
/** The same word at both ends of four lines. */
const writing = HEIGHTS.flatMap((y) => [0.04, 0.84].map((x) => ({ text: "seen", x, y })));
let n = 0;
function pageOf(photo: Buffer): Page {
  const path = join(dir, `photo-${n++}.jpg`);
  writeFileSync(path, photo);
  return { path, width: 1200, height: 1600, hash: "", from: { mediaPath: path, index: 0 } } as unknown as Page;
}
/** How high the blue words stand on the left and on the right half, as shares of the picture. */
async function wordsOn(path: string): Promise<[number[], number[]]> {
  const img = await loadImage(path);
  const c = createCanvas(img.width, img.height);
  const g = c.getContext("2d");
  g.drawImage(img, 0, 0);
  const [w, h] = [img.width, img.height];
  const { data } = g.getImageData(0, 0, w, h);
  const heights = (from: number, to: number): number[] => {
    const rows: number[] = [];
    for (let y = 0; y < h; y++) {
      let blue = 0;
      for (let x = from; x < to; x++) if (data[(y * w + x) * 4 + 2]! - data[(y * w + x) * 4]! > 22) blue++;
      if (blue > 1) rows.push(y);
    }
    const words: number[][] = [];
    for (const y of rows) {
      const last = words.at(-1);
      if (last === undefined || y - last.at(-1)! > 0.05 * h) words.push([y]);
      else last.push(y);
    }
    return words.map((r) => (r[0]! + r.at(-1)!) / 2 / h);
  };
  return [heights(0, w >> 1), heights(w >> 1, w)];
}
const apart = ([a, b]: [number[], number[]]): number => Math.max(...a.map((y, i) => Math.abs(y - (b[i] ?? 9))));

describe("a page of an exercise book photographed from the side", () => {
  it.each([
    ["leaning", "ruled", { tilt: [0, 0, 12] as const }],
    ["far from upright", "ruled", { tilt: [6, 8, -27] as const }],
    ["from the corner", "ruled", { tilt: [24, -28, 8] as const }],
    ["with the page standing up at its spine, half in shadow", "ruled", { tilt: [18, 14, 5] as const, curl: 0.12, shadow: true }],
    ["on squared paper", "squared", { tilt: [16, 22, -9] as const }],
  ])("has its lines level when it was taken %s", async (_, paper, side) => {
    const page = pageOf(await photoOf([{ seed: 1, writing, paper: paper as "ruled" | "squared" }], side));
    const got = await level(page);
    expect(got.path).toMatch(/-level\.jpg$/u);
    const words = await wordsOn(got.path);
    expect(words.map((half) => half.length)).toEqual([4, 4]);
    expect(apart(words)).toBeLessThan(0.012);
  }, 60_000);

  it("stays as it was sent when its lines are level, and when it has none", async () => {
    const straight = pageOf(await photoOf([{ seed: 1, writing, paper: "ruled" }]));
    expect((await level(straight)).path).toBe(straight.path);
    const c = createCanvas(900, 1200);
    const g = c.getContext("2d");
    g.fillStyle = "#c8c0b0";
    g.fillRect(0, 0, 900, 1200);
    for (let i = 0; i < 60; i++) {
      g.fillStyle = `hsl(${(i * 67) % 360} 40% ${30 + ((i * 13) % 40)}%)`;
      g.beginPath();
      g.arc((i * 331) % 900, (i * 557) % 1200, 20 + ((i * 7) % 60), 0, 7);
      g.fill();
    }
    const toys = pageOf(await c.encode("jpeg", 90));
    expect((await level(toys)).path).toBe(toys.path);
  }, 60_000);
});
