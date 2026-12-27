import { describe, expect, it } from "vitest";
import type { Box } from "../domain/scoring.js";
import type { Block } from "../media/documents.js";
import { DRAWN, drawDocument, type DrawnLine } from "../media/draw-document.js";
import { placeTyped } from "./typed.js";

/** Answers a student typed in a file, on the pages he draws of it. The model says which answer is whose; its places are a line off. Invented. */

const text = (s: string, o: { heading?: boolean; indent?: number } = {}): Block => ({ kind: "text", runs: [{ text: s }], ...o });
async function linesOf(blocks: readonly Block[]): Promise<DrawnLine[]> {
  const { pages } = await drawDocument(blocks, 1, () => Promise.resolve(undefined));
  return pages[0]?.lines ?? [];
}
const said = (l: DrawnLine): string => l.parts.map(([s]) => s).join("");
/** The model's place for what stands on that line: `down` pixels too low. */
const near = (l: DrawnLine, down: number): Box => ({ x: 0.1, y: (l.y + down) / DRAWN.height, w: 0.3, h: l.h / DRAWN.height });
/** The line a place is on, by its middle. */
const lineAt = (lines: readonly DrawnLine[], b: Box | undefined): string | undefined => {
  const y = b === undefined ? -1 : (b.y + b.h / 2) * DRAWN.height;
  const on = lines.find((l) => y > l.y && y < l.y + l.h);
  return on === undefined ? undefined : said(on);
};

const LIST = [
  text("Unit 9", { heading: true }),
  text("1."),
  ...["1. Our cat sleeps on the roof.", "2. They were painting the fence", "3. some", "4. some", "5.", "6. any"].map((s) => text(s, { indent: 1 })),
  text("2."),
  ...["1. b", "2. I", "3. a", "4. writen", "5) goes / went"].map((s) => text(s, { indent: 1 })),
];

describe("answers typed in a file", () => {
  it("are found on their own lines, equal ones and empty ones too, though each was seen a line too low; the letters are the file's", async () => {
    const lines = await linesOf(LIST);
    const at = (s: string, nth = 0): DrawnLine => lines.filter((l) => said(l) === s)[nth] as DrawnLine;
    const seen: [item: string, answer: string, line: DrawnLine][] = [
      ["1", "Our cat sleeps on the roof.", at("1. Our cat sleeps on the roof.")],
      ["2", "They were painting the fence", at("2. They were painting the fence")],
      ["3", "some", at("3. some")],
      ["4", "some", at("4. some")],
      ["5", "", at("5.")],
      ["6", "any", at("6. any")],
      ["1", "b", at("1. b")],
      ["2", "l", at("2. I")],
      ["3", "a", at("3. a")],
      ["4", "written", at("4. writen")],
      ["5", "went", at("5) goes / went")],
    ];
    for (const down of [0, 38, -30]) {
      const got = placeTyped(lines, seen.map(([item, answer, l]) => ({ item, answer, box: near(l, down) })), DRAWN);
      expect(got?.map((g) => lineAt(lines, g?.box)), `${down}`).toEqual(seen.map(([, , l]) => said(l)));
      expect(got?.[7]?.answer).toBe("I");
      expect(got?.[9]?.answer).toBe("writen"); // the student's mistake stays one
      expect(got?.[4]?.answer).toBeUndefined();
    }
    // The answer alone, without its number; and of two words typed, the one that was meant.
    const [first, last] = [0, 10].map((i) => placeTyped(lines, seen.slice(i, i + 1).map(([item, answer, l]) => ({ item, answer, box: near(l, 0) })), DRAWN)?.[0]);
    const line = at("1. Our cat sleeps on the roof.");
    expect((first?.box.x ?? 0) * DRAWN.width).toBeGreaterThan(line.x + 15);
    expect((last?.box.x ?? 0) * DRAWN.width).toBeGreaterThan(at("5) goes / went").x + 80);
  });

  it("in a table, and over two lines, are found as well", async () => {
    const long = "because the lift had stopped between two floors and nobody could hear them shouting for almost an hour that evening";
    const lines = await linesOf([{ kind: "table", rows: [[[{ text: "1" }], [{ text: "went" }]], [[{ text: "2" }], [{ text: "saw" }]]] }, text(`3. ${long}`)]);
    const got = placeTyped(lines, [{ item: "1", answer: "went" }, { item: "2", answer: "saw" }, { item: "3", answer: long }], DRAWN);
    expect(got?.every((g) => g !== undefined)).toBe(true);
    // Its last line is where the mark goes.
    expect(lineAt(lines, got?.[2]?.box)).toBe(said(lines.at(-1) as DrawnLine));
    expect((got?.[1]?.box.y ?? 0) - (got?.[0]?.box.y ?? 0)).toBeGreaterThan(0.01);
  });

  it("on a photo pasted into a file there is nothing to find: the page is read as a photo is", async () => {
    const lines = await linesOf([text("Bài tập tuần này của em")]);
    expect(placeTyped(lines, [{ item: "1", answer: "went" }, { item: "2", answer: "saw" }, { item: "3", answer: "had" }], DRAWN)).toBeUndefined();
    expect(placeTyped([], [{ item: "1", answer: "went" }], DRAWN)).toBeUndefined();
  });

  it("an answer that is not there is left without a place, and never given another's letters", async () => {
    const lines = await linesOf(["1. went", "2. saw", "3. had", "4. sang"].map((s) => text(s)));
    const got = placeTyped(lines, [{ item: "1", answer: "went" }, { item: "2", answer: "saw" }, { item: "3", answer: "had" }, { item: "7", answer: "umbrella" }], DRAWN);
    expect(got?.map((g) => lineAt(lines, g?.box))).toEqual(["1. went", "2. saw", "3. had", undefined]);
  });
});
