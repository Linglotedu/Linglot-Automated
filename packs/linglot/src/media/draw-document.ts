/** Draws the blocks of a document (`documents.ts`) on A4 pages, in a font with every Vietnamese letter and phonetic sign. */
import { loadMarks, MARK_FONT, TEXT_FONT } from "../grading/annotate.js";
import type { Block, Run } from "./documents.js";

const W = 1240;
const H = 1754;
const MARGIN = 90;
const SIZE = 25;
const LINE = 1.42;

/** The size of every page drawn here. */
export const DRAWN = { width: W, height: H };

type Piece = Run & { width: number; px: number };
/** A line as it stands on its page: its words and the white between them with their widths, from `x` on. `y` and `h`: its letters, in pixels. */
export type DrawnLine = { x: number; y: number; h: number; parts: (readonly [text: string, width: number])[] };
type DrawnPage = { png: Uint8Array; width: number; height: number; lines: DrawnLine[] };

/**
 * The pages, at most `limit` of them, and how many there would be. `openPicture`: a picture of the document as something the canvas
 * opens, or undefined when it cannot be.
 */
export async function drawDocument(blocks: readonly Block[], limit: number, openPicture: (bytes: Uint8Array) => Promise<Uint8Array | undefined>): Promise<{ pages: DrawnPage[]; total: number }> {
  const lib = await loadMarks();
  const canvas = lib.createCanvas(W, H);
  const g = canvas.getContext("2d");
  const pages: DrawnPage[] = [];
  let total = 1;
  let pictures = 0;
  let y = MARGIN;
  let lines: DrawnLine[] = [];
  const clear = (): void => {
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, W, H);
    lines = [];
  };
  const finish = async (): Promise<void> => {
    if (pages.length < limit) pages.push({ png: await canvas.encode("png"), ...DRAWN, lines });
  };
  const next = async (): Promise<void> => {
    await finish();
    total++;
    clear();
    y = MARGIN;
  };
  const font = (r: Run, px: number): string => `${px}px ${r.bold === true ? `${MARK_FONT}, ` : ""}${TEXT_FONT}`;
  /** The lines of some runs in a width; a word wider than the line is cut. */
  const wrap = (runs: readonly Run[], width: number, px: number): Piece[][] => {
    const out: Piece[][] = [[]];
    let used = 0;
    for (const r of runs) {
      g.font = font(r, px);
      for (const part of r.text.split(/(\n|\s+)/u)) {
        if (part === "") continue;
        if (part === "\n") {
          out.push([]);
          used = 0;
          continue;
        }
        let rest = part;
        while (rest !== "") {
          let piece = rest;
          let w = g.measureText(piece).width;
          if (used + w > width && used > 0 && piece.trim() !== "") {
            out.push([]);
            used = 0;
          }
          while (used === 0 && w > width && piece.length > 1) {
            piece = piece.slice(0, Math.max(1, Math.floor(piece.length * Math.min(0.95, width / w))));
            w = g.measureText(piece).width;
          }
          out.at(-1)?.push({ ...r, text: piece, width: w, px });
          used += w;
          rest = rest.slice(piece.length);
        }
      }
    }
    return out;
  };
  const write = (line: readonly Piece[], x0: number, top: number): void => {
    let x = x0;
    const px = line[0]?.px ?? SIZE;
    if (line.some((p) => p.text.trim() !== "")) lines.push({ x: x0, y: Math.round(top + px * 0.27), h: Math.round(px * 1.02), parts: line.map((p) => [p.text, Math.round(p.width * 10) / 10] as const) });
    for (const p of line) {
      const base = top + p.px * 1.05;
      if (p.mark !== undefined) {
        g.fillStyle = p.mark;
        g.fillRect(x, top + p.px * 0.12, p.width, p.px * 1.2);
      }
      // White or nearly white letters would vanish on the page.
      const light = p.color !== undefined && [1, 3, 5].every((i) => parseInt(p.color!.slice(i, i + 2), 16) > 215);
      g.fillStyle = p.color === undefined || light ? "#111111" : p.color;
      g.font = font(p, p.px);
      g.fillText(p.text, x, base);
      if (p.underline === true) g.fillRect(x, base + 4, p.width, 2);
      if (p.strike === true) g.fillRect(x, base - p.px * 0.32, p.width, 2);
      x += p.width;
    }
  };
  /** A piece `h` high fits here, or on the next page. */
  const room = async (h: number): Promise<void> => {
    if (y + h > H - MARGIN && y > MARGIN) await next();
  };

  clear();
  for (const b of blocks) {
    // Past the limit only the count goes on; a very long file stops being counted too.
    if (total > limit + 200) break;
    if (b.kind === "page") {
      if (y > MARGIN) await next();
    } else if (b.kind === "text") {
      const px = b.heading === true ? SIZE * 1.25 : SIZE;
      const x = MARGIN + (b.indent ?? 0) * 34;
      for (const line of wrap(b.heading === true ? b.runs.map((r) => ({ ...r, bold: true })) : b.runs, W - MARGIN - x, px)) {
        await room(px * LINE);
        write(line, x, y);
        y += px * LINE;
      }
      y += SIZE * 0.25;
    } else if (b.kind === "picture") {
      // Past the pages that are kept, pictures are not opened: a book of scans would keep him busy for nothing.
      if (total > limit || ++pictures > 60) continue;
      const opened = await openPicture(b.bytes).catch(() => undefined);
      if (opened === undefined) continue;
      const img = await lib.loadImage(Buffer.from(opened)).catch(() => undefined);
      // Lines and bullets drawn as tiny pictures say nothing.
      if (img === undefined || img.width < 24 || img.height < 24) continue;
      const k = Math.min(1.6, (W - 2 * MARGIN) / img.width, (H - 2 * MARGIN) / img.height, 1100 / img.height);
      await room(img.height * k + 12);
      g.drawImage(img, MARGIN, y, img.width * k, img.height * k);
      y += img.height * k + 16;
    } else {
      const cols = Math.max(0, ...b.rows.map((r) => r.length));
      if (cols === 0) continue;
      const px = cols > 8 ? 15 : cols > 5 ? 19 : 22;
      const pad = 8;
      // Columns as wide as what they hold, shrunk together to the page.
      const want = Array.from({ length: cols }, (_, c) => Math.min(520, Math.max(36, ...b.rows.map((r) => Math.max(0, ...wrap(r[c] ?? [], 5000, px).map((l) => l.reduce((s, p) => s + p.width, 0))))) + 2 * pad + 2));
      const scale = Math.min(1, (W - 2 * MARGIN) / want.reduce((s, w) => s + w, 0));
      const widths = want.map((w) => w * scale);
      for (const r of b.rows) {
        const cells = widths.map((w, c) => wrap(r[c] ?? [], Math.max(12, w - 2 * pad), px));
        const h = Math.min(H - 2 * MARGIN, Math.max(1, ...cells.map((c) => c.length)) * px * 1.32 + 2 * pad);
        await room(h);
        let x = MARGIN;
        cells.forEach((lines, c) => {
          const w = widths[c] ?? 0;
          g.strokeStyle = "#777777";
          g.lineWidth = 1.5;
          g.strokeRect(x, y, w, h);
          lines.slice(0, Math.floor((h - 2 * pad) / (px * 1.32)) + 1).forEach((l, i) => write(l, x + pad, y + pad + i * px * 1.32));
          x += w;
        });
        y += h;
      }
      y += SIZE * 0.6;
    }
  }
  if (y > MARGIN || total === 1) await finish();
  else total--;
  return { pages, total };
}
