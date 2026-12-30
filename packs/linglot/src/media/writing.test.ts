import { mkdtempSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bookPage, photoOf } from "../../test/fixtures/book-page.js";
import type { Box } from "../domain/scoring.js";
import { drawFlat, lay, shotOf } from "./flatten.js";
import type { Question } from "./places.js";
import { onOwnLines, onThePen, partOf, standOn, writingOn, type Read, type Writing } from "./writing.js";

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

describe("an answer to a question the book knows", () => {
  /** A page of the book as it lies on the picture: moved and a little smaller. A line of print is 0.011 high, the next one 0.0145 lower. */
  const carry = (x: number, y: number): readonly [number, number] => [0.05 + 0.9 * x, 0.02 + 0.95 * y];
  const W = 500;
  const H = 700;
  const page = (...pen: (readonly [x0: number, y0: number, x1: number, y1: number])[]): Writing => {
    const on = new Uint8Array(W * H);
    for (const [x0, y0, x1, y1] of pen) {
      const [[a, b], [c, d]] = [carry(x0, y0), carry(x1, y1)];
      for (let y = Math.round(b * H); y < Math.round(d * H); y++) on.fill(1, y * W + Math.round(a * W), y * W + Math.round(c * W));
    }
    return { w: W, h: H, on, carry };
  };
  const top = (n: number): number => 0.3 + 0.0145 * n;
  /** Question `n`: "n The word is ____ here", with its gap from 0.3 to 0.42. */
  const gapped = (n: number): Question => ({ lines: [[0.1, top(n), 0.6, top(n) + 0.011]], gaps: [[0.3, top(n) + 0.011, 0.42]], end: top(n + 1), words: [["The", 0.12, 0.15, 0], ["word", 0.16, 0.2, 0], ["is", 0.21, 0.23, 0], ["here", 0.5, 0.55, 0]] });
  /** Written into the gap of question `n`. */
  const inGap = (n: number): readonly [number, number, number, number] => [0.32, top(n) + 0.001, 0.38, top(n) + 0.011];
  const box = (x0: number, y0: number, x1: number, y1: number): Box => {
    const [[x, y], [a, b]] = [carry(x0, y0), carry(x1, y1)];
    return { x, y, w: a - x, h: b - y };
  };
  const near = (v: number, digits: number): number => expect.closeTo(v, digits) as number;
  const middle = (b: Box | undefined): number => (b === undefined ? NaN : (b.y + b.h / 2 - 0.02) / 0.95);

  it("stands on that question's own line however far off it was read, and what was left empty is its gap", () => {
    const writing = page(inGap(0), inGap(1), inGap(2), inGap(4), [0, top(4) + 0.06, 1, top(4) + 0.067]);
    const read = (n: number, off: number, says = "word"): { box: Box; says: string; stand: ReturnType<typeof standOn> } => ({ box: box(0.32, top(n) + off, 0.38, top(n) + 0.011 + off), says, stand: standOn(writing, gapped(n), [0.08, 0.28, 0.98, top(5)]) });
    // The last one four lines too low, where the edge of the scan is as dark as a pen; the first half a line too high.
    const got = onOwnLines(writing, [read(0, -0.007), read(1, 0), read(2, 0.0145), read(3, 0.02, ""), read(4, 0.058)]);
    for (const n of [0, 1, 2, 4]) expect(Math.abs(middle(got[n]) - (top(n) + 0.0055))).toBeLessThan(0.004);
    const [left, line] = carry(0.3, top(3) + 0.011);
    expect(got[3]?.x).toBeCloseTo(left, 5);
    expect((got[3]?.y ?? 0) + (got[3]?.h ?? 0)).toBeCloseTo(line, 5);
  });

  it("is as wide as what is written there, also when a single digit was read half beside it", () => {
    const digit = [0.33, top(0) + 0.001, 0.337, top(0) + 0.011] as const;
    const writing = page(digit);
    const got = onOwnLines(writing, [{ box: box(0.335, top(0), 0.36, top(0) + 0.011), says: "3", stand: standOn(writing, gapped(0)) }])[0];
    const want = box(...digit);
    expect(Math.abs((got?.x ?? 0) - want.x)).toBeLessThan(0.004);
    expect(Math.abs((got?.w ?? 0) - want.w)).toBeLessThan(0.006);
  });

  it("is the printed words with their ring when those were ringed or underlined", () => {
    const choice = (n: number): Question => ({ lines: [[0.1, top(n), 0.6, top(n) + 0.011]], gaps: [], end: top(n + 1), words: [["painted", 0.1, 0.17, 0], ["not", 0.27, 0.295, 0], ["yellow", 0.3, 0.36, 0], ["/", 0.37, 0.375, 0], ["green", 0.38, 0.43, 0]] });
    // A line under "green" of question 0, a ring around "not yellow" of question 2: its upper and its lower half.
    const writing = page([0.38, top(0) + 0.012, 0.43, top(0) + 0.0145], [0.262, top(2) - 0.004, 0.367, top(2) - 0.001], [0.262, top(2) + 0.012, 0.367, top(2) + 0.015]);
    const got = onOwnLines(writing, [{ box: box(0.38, top(0) - 0.009, 0.43, top(0) + 0.002), says: "green", stand: standOn(writing, choice(0)) }, { box: undefined, says: "not yellow", stand: standOn(writing, choice(2)) }]);
    expect(got).toEqual([box(0.38, top(0), 0.43, top(0) + 0.011), box(0.262, top(2), 0.367, top(2) + 0.011)].map((b) => ({ x: near(b.x, 2), y: near(b.y, 5), w: near(b.w, 2), h: near(b.h, 5) })));
  });

  it("stays where it was read when most of the exercise is written somewhere else, and so does one that went to the margin", () => {
    // A crossword: the clues are below, the answers in the grid above them.
    const grid = page([0.2, 0.1, 0.3, 0.12], [0.2, 0.14, 0.3, 0.16], [0.2, 0.18, 0.3, 0.2]);
    const inGrid = [0, 1, 2].map((n) => ({ box: box(0.2, 0.1 + 0.04 * n, 0.3, 0.12 + 0.04 * n), says: "word", stand: standOn(grid, gapped(n)) }));
    expect(onOwnLines(grid, inGrid)).toEqual([undefined, undefined, undefined]);
    const margin = page(inGap(0), inGap(1), [0.8, 0.5, 0.9, 0.51]);
    const reads = [0, 1, 2].map((n) => ({ box: n === 2 ? box(0.8, 0.5, 0.9, 0.51) : box(0.32, top(n), 0.38, top(n) + 0.011), says: "word", stand: standOn(margin, gapped(n)) }));
    expect(onOwnLines(margin, reads).map((b) => b === undefined)).toEqual([false, false, true]);
    // Nothing is known of a picture that is no page of the book, nor of a question whose lines were not found.
    expect(standOn({}, gapped(0))).toBeUndefined();
    expect(onOwnLines(margin, [{ box: box(0.32, top(0), 0.38, top(1)), says: "word", stand: standOn(margin, { lines: [], gaps: [], end: 0.5, words: [] }) }])).toEqual([undefined]);
  });

  it("belongs to a part of the page that holds the whole exercise", () => {
    const items = (n: number): Map<string, Question> => new Map(Array.from({ length: n }, (_, i) => [String(i + 1), gapped(i)]));
    const e = { box: [0.08, 0.25, 0.98, 0.9] as const, items: items(4) };
    const part = partOf({ carry }, e, 5);
    expect([part?.y, (part?.y ?? 0) + (part?.h ?? 0)].map((y) => ((y ?? 0) - 0.02) / 0.95)).toEqual([expect.closeTo(top(0) - 0.001 - 0.0105, 2), expect.closeTo(top(4) + 0.0105, 2)]);
    // Too few questions known: the exercise with its instruction, but not when it runs down the whole page.
    expect(partOf({ carry }, { ...e, items: items(1) }, 5)).toBeUndefined();
    expect(partOf({ carry }, { box: [0.08, 0.2, 0.98, 0.43], items: new Map() }, 1)).toMatchObject({ y: near(0.02 + 0.95 * 0.2 - 0.01, 5) });
  });
});
