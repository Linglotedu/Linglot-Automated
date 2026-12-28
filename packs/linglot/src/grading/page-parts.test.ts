import { describe, expect, it } from "vitest";
import type { Box } from "../domain/scoring.js";
import { pageParts } from "./page-parts.js";

/** A photo from a phone held upright, and one held across. */
const TALL = { width: 1500, height: 2000 };
const LONG = { width: 2000, height: 1500 };
const box = (x0: number, x1: number, y0: number, y1: number): Box => ({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
/** Lines of text from edge to edge of this part, in squares half over one another. */
function text(...parts: Box[]): Box[] {
  const out: Box[] = [];
  for (const p of parts) for (let y = p.y; y + 0.1 <= p.y + p.h + 1e-9; y += 0.05) for (let x = p.x; x + 0.1 <= p.x + p.w + 1e-9; x += 0.05) out.push({ x, y, w: 0.1, h: 0.1 });
  return out;
}
const edges = (parts: (Box | undefined)[]): (number[] | undefined)[] => parts.map((b) => b && [b.x, b.x + b.w, b.y, b.y + b.h].map((v) => Math.round(v * 100) / 100));

describe("where the pages of a photo lie", () => {
  const PAGE = text(box(0.1, 0.9, 0.1, 0.9));
  it.each([
    ["is right: it stays", [box(0.05, 0.95, 0.05, 0.95)], [0.05, 0.95, 0.05, 0.95]],
    ["stops above the last exercises", [box(0.05, 0.95, 0.05, 0.6)], [0.05, 0.95, 0.05, 0.9]],
    ["begins below the first", [box(0.05, 0.95, 0.4, 0.95)], [0.05, 0.95, 0.1, 0.95]],
    ["is one of the page's columns", [box(0.05, 0.5, 0.05, 0.95)], [0.05, 0.9, 0.05, 0.95]],
    ["is one of its columns and stops early as well", [box(0.05, 0.5, 0.05, 0.6)], [0.05, 0.9, 0.05, 0.9]],
    ["is its two columns, taken for two pages", [box(0.05, 0.5, 0.05, 0.95), box(0.5, 0.95, 0.05, 0.95)], [0.05, 0.95, 0.05, 0.95]],
    ["is its two columns, and they stop early", [box(0.05, 0.5, 0.05, 0.5), box(0.5, 0.95, 0.05, 0.5)], [0.05, 0.95, 0.05, 0.9]],
    ["is two pages without a place", [undefined, undefined], [0.1, 0.9, 0.1, 0.9]],
  ] as const)("one page, and what the model says %s", (_, told, whole) => {
    expect(edges(pageParts(TALL, told, PAGE))).toEqual([whole]);
  });

  it("leaves out the page beside it, a page number and a scanner's stamp", () => {
    const page = box(0.02, 0.7, 0.05, 0.95);
    expect(edges(pageParts(TALL, [page], [...text(box(0.05, 0.65, 0.1, 0.9)), ...text(box(0.8, 1, 0.1, 0.9))]))).toEqual([[0.02, 0.7, 0.05, 0.95]]);
    expect(edges(pageParts(TALL, [box(0.05, 0.95, 0.05, 0.88)], [...PAGE.filter((t) => t.y < 0.75), ...text(box(0.6, 0.9, 0.9, 1))]))).toEqual([[0.05, 0.95, 0.05, 0.88]]);
  });

  it("keeps the two pages of an open book apart, each with all of its text; without a place they are cut in the middle", () => {
    const open = text(box(0.05, 0.45, 0.1, 0.9), box(0.55, 0.95, 0.1, 0.9));
    const [left, right] = [box(0.02, 0.5, 0.05, 0.95), box(0.5, 0.98, 0.05, 0.95)];
    expect(edges(pageParts(LONG, [left, right], open))).toEqual([[0.02, 0.5, 0.05, 0.95], [0.5, 0.98, 0.05, 0.95]]);
    expect(edges(pageParts(LONG, [{ ...left, h: 0.5 }, right], open))).toEqual([[0.02, 0.5, 0.05, 0.9], [0.5, 0.98, 0.05, 0.95]]);
    // Told the other way round, each keeps its place.
    expect(edges(pageParts(LONG, [right, left], open))).toEqual([[0.5, 0.98, 0.05, 0.95], [0.02, 0.5, 0.05, 0.95]]);
    expect(edges(pageParts(LONG, [undefined, undefined], open))).toEqual([[0.05, 0.5, 0.1, 0.9], [0.5, 0.95, 0.1, 0.9]]);
  });

  it("says nothing of a page whose place is not told, and trusts what is told when no line of text can be made out", () => {
    expect(pageParts(TALL, [undefined], PAGE)).toEqual([undefined]);
    expect(edges(pageParts(TALL, [box(0.05, 0.95, 0.05, 0.6)], []))).toEqual([[0.05, 0.95, 0.05, 0.6]]);
  });
});
