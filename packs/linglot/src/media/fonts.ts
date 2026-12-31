/**
 * The fonts of everything drawn here, embedded (`packs/linglot/assets/fonts`, with their licence) so that Vietnamese letters look the same on
 * every machine: DejaVu Sans Bold (cut to Latin and Vietnamese) for the tables, DejaVu Sans for the pages made of documents. The release
 * copies them to `assets/fonts`. `@napi-rs/canvas` is loaded only when something is drawn, as in `pages.ts`.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The family names the embedded fonts are registered under. */
export const BOLD_FONT = "LinglotBold";
/** Every Vietnamese letter and phonetic sign. */
export const TEXT_FONT = "LinglotText";
const FILES = { [BOLD_FONT]: "DejaVuSans-Bold.ttf", [TEXT_FONT]: "DejaVuSans.ttf" } as const;

type CanvasLib = typeof import("@napi-rs/canvas");
let canvasLib: Promise<CanvasLib> | undefined;

/** Beside the sources in development, in `assets/fonts` in a release bundle. */
export function fontPath(family: keyof typeof FILES): string {
  const file = FILES[family];
  const here = dirname(fileURLToPath(import.meta.url));
  const tries = [join(here, "..", "..", "assets", "fonts", file), join(here, "..", "..", "..", "assets", "fonts", file), join(here, "assets", "fonts", file)];
  const found = tries.find((p) => existsSync(p));
  if (found === undefined) throw new Error(`The font ${file} is missing (looked in ${tries.join(", ")})`);
  return found;
}

/** The canvas library with the embedded fonts registered (once). */
export function loadFonts(): Promise<CanvasLib> {
  canvasLib ??= import("@napi-rs/canvas").then((lib) => {
    for (const family of [BOLD_FONT, TEXT_FONT] as const) if (!lib.GlobalFonts.has(family)) lib.GlobalFonts.registerFromPath(fontPath(family), family);
    return lib;
  });
  return canvasLib;
}

/** The width of `text` drawn at `px` pixels. */
export type Measure = (text: string, px: number) => number;

/** Text widths in the tables' font, from the canvas library. */
export async function fontMeasure(): Promise<Measure> {
  const g = (await loadFonts()).createCanvas(1, 1).getContext("2d");
  return (text, px) => {
    g.font = `${px}px ${BOLD_FONT}`;
    return g.measureText(text).width;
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

/** Self-test: the fonts are there and draw text (release bundle and Docker image). */
export async function fontsSelfTest(): Promise<void> {
  if (!((await fontMeasure())("Thống kê", 20) > 0)) throw new Error("the tables' font does not measure text");
}
