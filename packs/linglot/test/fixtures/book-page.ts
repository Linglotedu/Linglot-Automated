import { fileURLToPath } from "node:url";
import { createCanvas, GlobalFonts, loadImage, type Canvas } from "@napi-rs/canvas";

/* An invented workbook page, and photos of it as students take them: from the side, turned, curled, half in shadow. */

const FONT = "Book Page";
const HAND = "Book Page Hand";
const fontAt = (file: string): string => fileURLToPath(new URL(`../../assets/fonts/${file}`, import.meta.url));
const WORDS = "the river garden window market yellow never before their quickly under bridge teacher answer listen morning because letter travel friend question sentence picture between simple past choose correct verb complete each word match write story town people always summer winter small open closed kitchen music island".split(" ");
const PAGE = { w: 1000, h: 1414 };

function random(seed: number): () => number {
  let r = seed * 7919 + 17;
  return () => (r = (Math.imul(r, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
}

/** A page of an exercise book: nothing but its lines. */
function drawPaper(kind: "ruled" | "squared"): Canvas {
  if (!GlobalFonts.has(HAND)) GlobalFonts.registerFromPath(fontAt("Mynerve.ttf"), HAND);
  const c = createCanvas(PAGE.w, PAGE.h);
  const g = c.getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, PAGE.w, PAGE.h);
  g.fillStyle = "#b4b8bd";
  for (let y = 60; y < PAGE.h; y += kind === "ruled" ? 44 : 22) g.fillRect(0, y, PAGE.w, 2);
  if (kind === "squared") for (let x = 20; x < PAGE.w; x += 22) g.fillRect(x, 0, 2, PAGE.h);
  return c;
}

function drawPage(seed: number): Canvas {
  if (!GlobalFonts.has(FONT)) GlobalFonts.registerFromPath(fontAt("DejaVuSans.ttf"), FONT);
  if (!GlobalFonts.has(HAND)) GlobalFonts.registerFromPath(fontAt("Mynerve.ttf"), HAND);
  const c = createCanvas(PAGE.w, PAGE.h);
  const g = c.getContext("2d");
  const next = random(seed);
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, PAGE.w, PAGE.h);
  g.fillStyle = "#444444";
  g.fillRect(70, 60, 220, 34);
  g.fillStyle = "#111111";
  for (const left of [70, 530]) {
    let n = 0;
    for (let y = 140; y < 1330; y += 26) {
      if (next() < 0.12) continue;
      const line: string[] = next() < 0.3 ? [String(++n)] : [];
      while (line.join(" ").length < 24 + next() * 14) line.push(WORDS[Math.floor(next() * WORDS.length)] as string);
      g.font = `${line[0] === String(n) ? 19 : 16}px "${FONT}"`;
      g.fillText(line.join(" "), left, y, 400);
    }
  }
  return c;
}

export const bookPage = async (seed: number): Promise<Buffer> => drawPage(seed).encode("jpeg", 92);

/** `x`, `y`: where on the page it is written, as shares of it; past 1 it stands on the paper beside the book's picture. */
type Writing = { text: string; x: number; y: number };
type Shown = { seed: number; writing?: readonly Writing[]; paper?: "ruled" | "squared" };
/** `tilt`: degrees around the lines, down the page, and in the picture; `curl`: how high the page stands at its spine; `close`: how much nearer than the whole page. */
type Side = { tilt?: readonly [number, number, number]; curl?: number; shadow?: boolean; close?: number };

/** A photo of a page lying on a desk, or of two side by side. */
export async function photoOf(pages: readonly Shown[], { tilt = [0, 0, 0], curl = 0, shadow = false, close = 1 }: Side = {}): Promise<Buffer> {
  const [W, H] = [1200, 1600];
  const photo = createCanvas(W, H);
  const g = photo.getContext("2d");
  g.fillStyle = "#8a6a48";
  g.fillRect(0, 0, W, H);
  const [a, b, c] = tilt.map((t) => (t * Math.PI) / 180) as [number, number, number];
  const all = pages.length * PAGE.w;
  /** Where a point of the open book is on the photo. */
  const at = (x: number, y: number): [number, number] => {
    const [u, v] = [x - all / 2, y - PAGE.h / 2];
    const spine = pages.length === 1 ? all : all / 2;
    const w = curl * PAGE.w * Math.exp(-Math.abs(x - spine) / 160);
    const [y1, z1] = [v * Math.cos(a) - w * Math.sin(a), v * Math.sin(a) + w * Math.cos(a)];
    const [x2, z2] = [u * Math.cos(b) + z1 * Math.sin(b), -u * Math.sin(b) + z1 * Math.cos(b)];
    const k = ((close * 0.8 * Math.min(W / all, H / PAGE.h)) * 2600) / (2600 - z2);
    return [W / 2 + k * (x2 * Math.cos(c) - y1 * Math.sin(c)), H / 2 + k * (x2 * Math.sin(c) + y1 * Math.cos(c))];
  };
  for (const [i, { seed, writing = [], paper: own }] of pages.entries()) {
    // The paper is a little wider than the book's picture of it.
    const EDGE = 90;
    const paper = createCanvas(PAGE.w + 2 * EDGE, PAGE.h);
    const p = paper.getContext("2d");
    p.fillStyle = "#ffffff";
    p.fillRect(0, 0, paper.width, paper.height);
    p.drawImage(own === undefined ? drawPage(seed) : drawPaper(own), EDGE, 0);
    p.fillStyle = "#1f3fbf";
    p.font = `30px "${HAND}"`;
    for (const t of writing) p.fillText(t.text, EDGE + t.x * PAGE.w, t.y * PAGE.h);
    const sheet = await loadImage(await paper.encode("png"));
    const S = 40;
    const [from, to] = [i === 0 ? -EDGE : 0, i === pages.length - 1 ? PAGE.w + EDGE : PAGE.w];
    for (let y = 0; y < PAGE.h; y += S) {
      for (let x = from; x < to; x += S) {
        const [w, h] = [Math.min(S, to - x), Math.min(S, PAGE.h - y)];
        const [o, r, d] = [at(i * PAGE.w + x, y), at(i * PAGE.w + x + w, y), at(i * PAGE.w + x, y + h)];
        g.setTransform((r[0] - o[0]) / w, (r[1] - o[1]) / w, (d[0] - o[0]) / h, (d[1] - o[1]) / h, o[0], o[1]);
        g.drawImage(sheet, x + EDGE, y, w, h, 0, 0, w + 0.7, h + 0.7);
      }
    }
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  if (shadow) {
    const dark = g.createLinearGradient(0, 0, W, H);
    dark.addColorStop(0.35, "rgba(40, 30, 10, 0)");
    dark.addColorStop(0.6, "rgba(40, 30, 10, 0.55)");
    g.fillStyle = dark;
    g.fillRect(0, 0, W, H);
  }
  return photo.encode("jpeg", 88);
}
