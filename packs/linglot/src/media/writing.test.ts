import { mkdtempSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bookPage, photoOf } from "../../test/fixtures/book-page.js";
import type { Box } from "../domain/scoring.js";
import { drawFlat, lay, shotOf } from "./flatten.js";
import { onThePen, writingOn, type Read, type Writing } from "./writing.js";

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "linglot-writing-"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

const moved = (r: Read, down: number, right = 0): Read => ({ ...r, box: { ...r.box, x: r.box.x + right, y: r.box.y + down } });
/** How far each place is from the true one, up or down and sideways. */
const off = (got: readonly Box[], truth: readonly Read[]): number => Math.max(...got.map((b, i) => Math.hypot(b.x - truth[i]!.box.x, b.y - truth[i]!.box.y)));

/** Five sentences of different length, line under line on ruled paper; the picture shows 1200 × 1600 with the page in its middle. */
const SENTENCES = ["We have never seen a green river", "She sang", "They have already sold the old boat", "He won it", "I have not been there"];
const at = (i: number): number => 0.22 + i * 0.062;
async function ruled(): Promise<{ writing: Writing; truth: Read[] }> {
  const path = join(dir, "ruled.jpg");
  writeFileSync(path, await photoOf([{ seed: 1, paper: "ruled", writing: SENTENCES.map((text, i) => ({ text, x: 0.1, y: at(i) })) }]));
  const writing = await writingOn(path);
  if (writing === undefined) throw new Error("nothing found");
  // Each is known to stand on its line; how far it reaches, its ink says.
  const { w, h, on } = writing;
  const truth = SENTENCES.map((text, i): Read => {
    const y = (800 + 0.8 * Math.min(1200 / 1000, 1600 / 1414) * (at(i) * 1414 - 707)) / 1600;
    const [top, low] = [Math.round((y - 0.012) * h), Math.round((y + 0.002) * h)];
    const xs = Array.from({ length: w }, (_, x) => x).filter((x) => x > 0.15 * w && x < 0.8 * w && Array.from({ length: low - top }, (_, r) => on[(top + r) * w + x]).includes(1));
    return { box: { x: xs[0]! / w, y: y - 0.013, w: (xs.at(-1)! + 1 - xs[0]!) / w, h: 0.016 }, letters: text.replace(/ /gu, "").length };
  });
  expect(truth.map((r) => r.box.w > 0.05)).toEqual(truth.map(() => true));
  return { writing, truth };
}

describe("the places read for the answers of an exercise", () => {
  it("are moved onto what was written when they stand a line too high or low, or closer together than the lines are; right ones are left alone", async () => {
    const { writing, truth } = await ruled();
    expect(onThePen(writing, truth)).toEqual(truth.map((r) => r.box));
    for (const wrong of [truth.map((r) => moved(r, 0.05)), truth.map((r) => moved(r, -0.05)), truth.map((r, i) => moved(r, -0.012 * i)), truth.map((r) => moved(r, 0.02, 0.1))]) {
      expect(off(onThePen(writing, wrong), truth)).toBeLessThan(0.015);
    }
  }, 60_000);

  it("one that stands on nothing goes to the writing beside it that belongs to no other", async () => {
    const { writing, truth } = await ruled();
    const got = onThePen(writing, truth.map((r, i) => (i === 1 ? moved(r, 0, 0.1) : r)));
    expect(off(got, truth)).toBeLessThan(0.015);
  }, 60_000);

  it("are told from the print on a page of the book, by its clean picture", async () => {
    const clean = join(dir, "page.jpg");
    writeFileSync(clean, await bookPage(1));
    const photo = join(dir, "photo.jpg");
    const letters = ["B", "D", "A", "C"];
    writeFileSync(photo, await photoOf([{ seed: 1, writing: letters.map((text, i) => ({ text, x: 1.012, y: 0.3 + i * 0.045 })) }], { tilt: [10, -14, 6] }));
    const shot = await shotOf(photo);
    const laid = await lay(shot, clean);
    if (laid === undefined) throw new Error("not laid");
    const flat = join(dir, "flat.jpg");
    await drawFlat(shot, laid, { left: 0, right: 0.1, top: 0, bottom: 0 }, flat);
    const writing = await writingOn(flat, clean);
    if (writing === undefined) throw new Error("nothing found");
    const truth = letters.map((_, i): Read => ({ box: { x: 1.012 / 1.1, y: 0.3 + i * 0.045 - 0.018, w: 0.02, h: 0.02 }, letters: 1 }));
    expect(off(onThePen(writing, truth.map((r) => moved(r, 0.035))), truth)).toBeLessThan(0.012);
  }, 60_000);
});
