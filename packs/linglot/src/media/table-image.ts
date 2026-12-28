/**
 * A table drawn as a PNG that reads well on a phone: a title, a head row, one row per student or class. A colour only warns of what
 * is missing or late, never of a low mark. The font is the one embedded for marked pages, so diacritics draw the same on every
 * machine; `@napi-rs/canvas` is loaded only when a table is drawn.
 */
import { fontMeasure, MARK_FONT, wrapText, type Measure } from "../grading/annotate.js";

/** What a cell says, on a light or a strong yellow, or in red or orange letters. */
export type Cell = string | { text: string; fill?: "light" | "strong"; ink?: "red" | "orange" | "soft" };
/** "narrow": no wider than its words (a number); "wide": running text, from the left. */
type Column = "narrow" | "wide" | undefined;

export type TableModel = {
  title: string;
  /** A smaller line under the title; none when empty. */
  subtitle?: string;
  /** The names of the columns; the first one heads the students. */
  head: string[];
  columns?: Column[];
  /** One row per student, the name first. */
  rows: Cell[][];
};

const PX = 26;
const PAD = 18;
const LINE = 34;
const MARGIN = 28;
/** A column gets no narrower than this and no wider than that; longer words go over several lines. */
const MIN_COL = 110;
const MAX_COL = 240;
const MAX_NAME = 380;
const MAX_WIDE = 520;
export const COLOR = { page: "#FFFFFF", title: "#12355B", text: "#1F2933", soft: "#52606D", head: "#1F5F99", headText: "#FFFFFF", even: "#F1F6FB", line: "#C9D6E2", light: "#FFF3B0", strong: "#FFC21A", red: "#D01616", orange: "#C96A00" };

type Laid = { widths: number[]; head: string[][]; rows: string[][][]; heights: number[]; headHeight: number };

const textOf = (c: Cell | undefined): string => (typeof c === "string" ? c : (c?.text ?? ""));

/** The width of each column and the lines of each cell. Pure: `measure` gives text widths. */
export function layoutTable(m: Pick<TableModel, "head" | "rows" | "columns">, measure: Measure): Laid {
  const widths = m.head.map((h, c) => {
    const kind = m.columns?.[c];
    const longest = Math.max(...m.rows.map((r) => measure(textOf(r[c]), PX)), ...h.split(" ").map((w) => measure(w, PX)), c === 0 ? measure(h, PX) : 0);
    return Math.ceil(Math.min(kind === "wide" ? MAX_WIDE : c === 0 ? MAX_NAME : MAX_COL, Math.max(kind === "narrow" ? 0 : MIN_COL, longest + 2 * PAD)));
  });
  const lines = (text: string, c: number): string[] => wrapText(text, PX, (widths[c] as number) - 2 * PAD, measure);
  const tall = (cells: string[][]): number => Math.max(1, ...cells.map((l) => l.length)) * LINE + PAD;
  const head = m.head.map(lines);
  const rows = m.rows.map((r) => m.head.map((_, c) => lines(textOf(r[c]), c)));
  return { widths, head, rows, heights: rows.map(tall), headHeight: tall(head) };
}

/** Draws the table and returns the PNG. */
export async function renderTable(m: TableModel): Promise<Buffer> {
  // Measuring loads the embedded font, which the drawing then uses.
  const measure = await fontMeasure();
  const { createCanvas } = await import("@napi-rs/canvas");
  const l = layoutTable(m, measure);
  const table = l.widths.reduce((a, b) => a + b, 0);
  const width = Math.ceil(Math.max(table, 620) + 2 * MARGIN);
  const title = wrapText(m.title, 34, width - 2 * MARGIN, measure);
  const sub = (m.subtitle ?? "") === "" ? [] : wrapText(m.subtitle as string, 22, width - 2 * MARGIN, measure);
  const top = MARGIN + title.length * 44 + sub.length * 30 + 18;
  const height = Math.ceil(top + l.headHeight + l.heights.reduce((a, b) => a + b, 0) + MARGIN);

  const c = createCanvas(width, height);
  const g = c.getContext("2d");
  const text = (s: string, x: number, y: number, px: number, color: string): void => {
    g.fillStyle = color;
    g.font = `${px}px ${MARK_FONT}`;
    g.fillText(s, x, y);
  };
  g.fillStyle = COLOR.page;
  g.fillRect(0, 0, width, height);
  title.forEach((s, i) => text(s, MARGIN, MARGIN + 34 + i * 44, 34, COLOR.title));
  sub.forEach((s, i) => text(s, MARGIN, MARGIN + title.length * 44 + 22 + i * 30, 22, COLOR.soft));

  let y = top;
  const row = (cells: string[][], h: number, color: string, said: Cell[] = []): void => {
    let x = MARGIN;
    cells.forEach((lines, i) => {
      const w = l.widths[i] as number;
      const c = said[i];
      const { fill: ground, ink } = typeof c === "object" ? c : {};
      if (ground !== undefined) {
        g.fillStyle = COLOR[ground];
        g.fillRect(x, y, w, h);
      }
      const first = y + (h - lines.length * LINE) / 2 + PX * 0.95;
      // Names and running text stand to the left, results in the middle of their column.
      const left = i === 0 || (m.columns?.[i] === "wide" && color !== COLOR.headText);
      lines.forEach((s, n) => text(s, left ? x + PAD : x + (w - measure(s, PX)) / 2, first + n * LINE, PX, ink === undefined ? color : COLOR[ink]));
      x += w;
    });
  };
  const fill = (h: number, color: string): void => {
    g.fillStyle = color;
    g.fillRect(MARGIN, y, table, h);
  };
  fill(l.headHeight, COLOR.head);
  row(l.head, l.headHeight, COLOR.headText);
  y += l.headHeight;
  l.rows.forEach((cells, i) => {
    const h = l.heights[i] as number;
    if (i % 2 === 1) fill(h, COLOR.even);
    row(cells, h, COLOR.text, m.rows[i]);
    y += h;
    g.fillStyle = COLOR.line;
    g.fillRect(MARGIN, y - 1, table, 1);
  });
  let x = MARGIN;
  for (const w of l.widths.slice(0, -1)) {
    x += w;
    g.fillRect(x - 1, top + l.headHeight, 1, y - top - l.headHeight);
  }
  return c.encode("png");
}
