import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, GlobalFonts, loadImage } from "@napi-rs/canvas";
import { afterAll, describe, expect, it } from "vitest";
import type { Graded } from "../domain/scoring.js";
import { annotate, annotateSelfTest, fontMeasure, HAND_FONT, MARK_FONT, MARK_RED, markFontPath, overlaySvg, wrapText } from "./annotate.js";

/**
 * The red marks on a graded page (Phase 3 plan, Task 6): golden images of a page with right, wrong and unsure marks and of a
 * perfect page; Vietnamese diacritics draw from the embedded font.
 * `UPDATE_GOLDEN=1` rewrites the golden images (look at them before committing).
 */

const here = dirname(fileURLToPath(import.meta.url));
const GOLDEN = join(here, "..", "..", "test", "fixtures", "annotate");
const tmp = mkdtempSync(join(tmpdir(), "linglot-annotate-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** A drawn workbook page (PNG, so no JPEG coder differs between machines): grey lines of "print" and black "answers". */
async function drawnPage(name: string): Promise<{ path: string; width: number; height: number }> {
  const c = createCanvas(900, 1200);
  const g = c.getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, 900, 1200);
  g.fillStyle = "#b0b0b0";
  for (let y = 80; y < 1150; y += 50) g.fillRect(60, y, 780, 6);
  g.fillStyle = "#000000";
  for (let i = 0; i < 6; i++) g.fillRect(100, 100 + i * 100, 150, 30);
  const path = join(tmp, `${name}.png`);
  writeFileSync(path, await c.encode("png"));
  return { path, width: 900, height: 1200 };
}

const box = (i: number) => ({ x: 100 / 900, y: (100 + i * 100) / 1200, w: 150 / 900, h: 30 / 1200 });
const item = (n: number, verdict: Graded["verdict"], o: Partial<Graded> = {}): Graded => ({ exercise: "1", item: String(n), answer: `a${n}`, verdict, key: `k${n}`, box: box(n - 1), ...o });

/** Right, right, wrong (key "went"), not counted, right but in doubt, excluded; and a wrong item the reading gave no place for. */
const MIXED: Graded[] = [
  item(1, "right"),
  item(2, "right"),
  item(3, "wrong", { answer: "goed", key: "went" }),
  item(4, "unsure"),
  item(5, "right", { doubt: true }),
  item(6, "excluded"),
  { exercise: "2", item: "4", answer: "has went", verdict: "wrong", key: "has gone" },
];
const PERFECT: Graded[] = [1, 2, 3, 4, 5, 6].map((n) => item(n, "right"));

/** Pixels of a PNG file as RGBA. */
async function pixels(path: string): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  const img = await loadImage(readFileSync(path));
  const c = createCanvas(img.width, img.height);
  const g = c.getContext("2d");
  g.drawImage(img, 0, 0);
  return { width: img.width, height: img.height, data: g.getImageData(0, 0, img.width, img.height).data };
}

/**
 * The drawn file against its golden image: same size, and at most 1% of the pixels clearly different (antialiasing may
 * differ a little between Windows and Linux; a missing or moved mark changes far more).
 */
async function expectGolden(file: string, name: string): Promise<void> {
  const golden = join(GOLDEN, name);
  if (process.env.UPDATE_GOLDEN === "1" || !existsSync(golden)) {
    if (process.env.CI !== undefined && !existsSync(golden)) throw new Error(`golden image ${name} is missing`);
    mkdirSync(GOLDEN, { recursive: true });
    writeFileSync(golden, readFileSync(file));
  }
  const a = await pixels(file);
  const b = await pixels(golden);
  expect([a.width, a.height]).toEqual([b.width, b.height]);
  let off = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const d = Math.max(Math.abs((a.data[i] ?? 0) - (b.data[i] ?? 0)), Math.abs((a.data[i + 1] ?? 0) - (b.data[i + 1] ?? 0)), Math.abs((a.data[i + 2] ?? 0) - (b.data[i + 2] ?? 0)));
    if (d > 64) off++;
  }
  expect(off / (a.width * a.height)).toBeLessThan(0.01);
}

/** Pixels of the teacher's red (or close to it) in a region. */
function redIn(p: { width: number; data: Uint8ClampedArray }, x0: number, y0: number, x1: number, y1: number): number {
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * p.width + x) * 4;
      if ((p.data[i] ?? 0) > 150 && (p.data[i + 1] ?? 255) < 90 && (p.data[i + 2] ?? 255) < 90) n++;
    }
  }
  return n;
}

const COMMENT = "Bài 1 câu 3 em viết “goed”, đáp án là “went”. Em ôn lại động từ bất quy tắc nhé.";

describe("annotate: golden images", () => {
  it("draws ✓, the struck answer with the key, the name, the score top-right and the comment at the bottom, and nothing of what he is not sure of", async () => {
    const page = await drawnPage("mixed");
    const out = join(tmp, "mixed.png");
    const got = await annotate({ page, items: MIXED, score: "7,5", comment: COMMENT, name: "Đỗ Đức Minh", out });
    expect(got).toMatchObject({ path: out, width: 900 });
    await expectGolden(out, "mixed.png");
    const p = await pixels(out);
    expect(redIn(p, 700, 0, 900, 140)).toBeGreaterThan(200); // the score
    expect(redIn(p, 252, 295, 500, 335)).toBeGreaterThan(15); // "went" beside item 3
    expect(redIn(p, 90, 395, 500, 435)).toBe(0); // nothing on or beside item 4, which is not counted
    expect(redIn(p, 252, 495, 500, 535)).toBeGreaterThan(15); // the tick of item 5, no other than a sure one
    expect(redIn(p, 90, 595, 500, 635)).toBe(0); // nothing beside the excluded item 6
  });

  it("draws a perfect page: ✓ everywhere, the score and the praise", async () => {
    const page = await drawnPage("perfect");
    const out = join(tmp, "perfect.png");
    await annotate({ page, items: PERFECT, score: "10", comment: "Điểm: 10. Em làm đúng hết cả bài rồi, cô khen em nhé!", name: "Lê An", out });
    await expectGolden(out, "perfect.png");
  });
});

describe("annotate: the marks", () => {
  it("crosses out a wrong answer, writes the key on a blank one, puts the name at the top left and a large score at the top right", async () => {
    const items = [item(1, "right"), item(2, "wrong", { answer: "goed", key: "went" }), item(3, "wrong", { answer: "", key: "saw" })];
    const svg = overlaySvg({ width: 900, height: 1200, items, score: "3,3", name: "Đỗ Đức Minh" }, await fontMeasure("hand")).svg;
    expect(svg.match(/<path /gu)).toHaveLength(2); // the tick and one crossing-out: no ring round the score
    expect(svg).not.toMatch(/<(?:rect|ellipse)/u); // nothing is painted over the page
    const saw = /<text x="([\d.]+)" y="([\d.]+)"[^>]*>saw</u.exec(svg);
    expect(Number(saw?.[1])).toBeGreaterThanOrEqual(100); // on its own line
    expect(Number(saw?.[1])).toBeLessThan(250);
    expect(svg).toContain(">went<");
    // A sentence that had no mistake, "put right": the words say so; an empty box to tick gets its tick.
    const ticks = overlaySvg({ width: 900, height: 1200, items: [item(1, "wrong", { answer: "They was -> They were", key: "✓" }), item(2, "wrong", { answer: "", key: "✓" })] }, await fontMeasure("hand")).svg;
    expect([ticks.includes(">no mistake<"), /<text [^>]*>[^<]*✓</u.test(ticks)]).toEqual([true, true]);
    expect(svg).toContain(">Đỗ Đức Minh<");
    expect(Number(/font-size="([\d.]+)"[^>]*>3,3</u.exec(svg)?.[1])).toBeGreaterThanOrEqual(60);
    // A very long name is made smaller, so it never runs under the score.
    const long = overlaySvg({ width: 900, height: 1200, items, score: "10", name: "Nguyễn Hoàng Phương Trần Thị Minh Khánh Linh Đan" }, await fontMeasure("hand")).svg;
    expect(Number(/font-size="([\d.]+)"[^>]*>Nguyễn/u.exec(long)?.[1])).toBeLessThan(36);
  });

  it("lists a wrong item with no place above the comment, with its key", async () => {
    const svg = overlaySvg({ width: 900, height: 1200, items: MIXED, comment: "x" }, await fontMeasure("hand")).svg;
    expect(svg).toContain("Bài 2, câu 4: has gone");
    expect(svg).toContain(`fill="${MARK_RED}"`);
  });

  it("draws the comment first and every unplaced wrong item with its key, growing the strip", async () => {
    const many: Graded[] = Array.from({ length: 25 }, (_, i) => ({ exercise: "2", item: String(i + 1), answer: "x", verdict: "wrong", key: `key${i + 1}` }));
    const o = overlaySvg({ width: 900, height: 1200, items: many, comment: "Nhận xét của cô." }, await fontMeasure("hand"));
    expect(o.svg).toContain("Nhận xét của cô.");
    expect(o.svg.indexOf("Nhận xét của cô.")).toBeLessThan(o.svg.indexOf("Bài 2, câu 1:"));
    for (let i = 1; i <= 25; i++) expect(o.svg).toContain(`Bài 2, câu ${i}: key${i}<`);
    expect(o.height).toBeGreaterThan(1200);
  });

  it("says how many unplaced wrong items are not shown when there are very many", async () => {
    const many: Graded[] = Array.from({ length: 100 }, (_, i) => ({ exercise: "2", item: String(i + 1), answer: "x", verdict: "wrong", key: "k" }));
    const svg = overlaySvg({ width: 900, height: 1200, items: many, comment: "Nhận xét của cô." }, await fontMeasure("hand")).svg;
    expect(svg).toContain("Nhận xét của cô.");
    expect(svg).toContain("Bài 2, câu 30: k<");
    expect(svg).not.toContain("Bài 2, câu 31:");
    expect(svg).toContain("… và 70 câu sai nữa");
  });

  it("puts the comment on a strip below the page when answers fill its bottom", async () => {
    const low: Graded[] = [{ ...item(1, "right"), box: { x: 0.1, y: 0.93, w: 0.2, h: 0.04 } }];
    const o = overlaySvg({ width: 900, height: 1200, items: low, comment: "Tốt lắm." }, await fontMeasure("hand"));
    expect(o.height).toBeGreaterThan(1200);
    const free = overlaySvg({ width: 900, height: 1200, items: [item(1, "right")], comment: "Tốt lắm." }, await fontMeasure("hand"));
    expect(free.height).toBe(1200);
  });

  /** A page of print: lines every 40 px with 14 px of white between them, and a white margin of 200 px on the left. */
  const lined = (x0: number, y0: number, x1: number, y1: number): number => {
    if (x1 <= 200 || y1 <= 300 || y0 >= 1200) return 0;
    for (let y = Math.max(300, Math.floor(y0)); y < Math.min(1200, y1); y++) if ((y - 300) % 40 < 30) return 0.3;
    return 0;
  };
  const keysOf = (svg: string) => [...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)" font-size="([\d.]+)"[^>]*>([^<]+)</gu)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), px: Number(m[3]), text: m[4] ?? "" }));

  it("writes the score and the name on the sheet when the photo shows the table around it; corners the answers lie outside of are not believed", async () => {
    // Photographed a little askew, from a fifth to four fifths of the picture.
    const sheet = [{ x: 0.2, y: 0.15 }, { x: 0.8, y: 0.2 }, { x: 0.78, y: 0.85 }, { x: 0.18, y: 0.8 }];
    const measure = await fontMeasure("hand");
    const drawn = (x: number, corners?: typeof sheet) =>
      overlaySvg({ width: 1000, height: 1000, items: [{ ...item(1, "right"), box: { x, y: 0.5, w: 0.05, h: 0.02 } }], score: "8,5", name: "Đỗ Đức Minh", comment: "Tốt lắm.", sheet: corners }, measure);
    const on = drawn(0.4, sheet);
    const [score, name] = ["8,5", "Đỗ Đức Minh"].map((text) => keysOf(on.svg).find((k) => k.text === text));
    expect(score!.x).toBeGreaterThan(500);
    expect(score!.x + measure("8,5", score!.px)).toBeLessThan(800);
    expect(name!.x).toBeGreaterThan(200);
    expect(name!.x + measure("Đỗ Đức Minh", name!.px)).toBeLessThan(score!.x);
    for (const k of [score, name]) {
      expect(k!.y - k!.px * 0.8).toBeGreaterThan(150);
      expect(k!.y).toBeLessThan(350);
    }
    expect(on.height).toBeGreaterThan(1000); // the comment never lands on the table
    expect(drawn(0.02, sheet).svg).toBe(drawn(0.02).svg);
    // On the picture itself: no red above the sheet, which begins at a seventh of it.
    const [page, out] = [await drawnPage("askew"), join(tmp, "askew-out.png")];
    await annotate({ page, items: [{ ...item(1, "right"), box: { x: 0.4, y: 0.5, w: 0.05, h: 0.02 } }], score: "8,5", name: "Đỗ Đức Minh", sheet, out });
    const p = await pixels(out);
    expect(redIn(p, 0, 0, 900, 175)).toBe(0);
    expect(redIn(p, 180, 175, 720, 420)).toBeGreaterThan(200);
  });

  it("never writes over print: beside the answer where there is room, smaller if need be, else in the margin with the question's number", async () => {
    const measure = await fontMeasure("hand");
    const rows: Graded[] = [1, 2, 3, 4].map((n) => ({ exercise: "1", item: String(n), answer: "some", verdict: "wrong", key: "a little", box: { x: 0.5, y: (300 + n * 120) / 1500, w: 0.06, h: 26 / 1500 } }));
    const crowded = keysOf(overlaySvg({ width: 1000, height: 1500, items: rows, ink: lined }, measure).svg);
    expect(crowded).toHaveLength(4);
    for (const t of crowded) {
      expect(lined(t.x, t.y - t.px * 0.7, t.x + measure(t.text, t.px), t.y), t.text).toBe(0);
      expect(t.text).toMatch(/^\d\. a little$/u);
    }
    const roomy = keysOf(overlaySvg({ width: 1000, height: 1500, items: rows }, measure).svg);
    roomy.forEach((t, n) => {
      expect(t.text).toBe("a little");
      expect(t.px).toBeLessThan(30);
      expect(Math.abs(t.y - (300 + (n + 1) * 120 + 20))).toBeLessThan(20); // on its own line
      expect(t.x).toBeGreaterThan(555);
      expect(t.x).toBeLessThan(600);
    });
  });

  it("writes an empty answer on its own line, also where the place is a little off, takes in a printed word or leans; what does not fit comes with its number", async () => {
    const c = createCanvas(900, 1200);
    const g = c.getContext("2d");
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, 900, 1200);
    g.fillStyle = "#202020";
    for (const y of [300, 500]) for (let x = 100; x < 190; x += 15) g.fillRect(x, y, 9, 22); // a printed word in front of each line
    g.fillStyle = "#a8a8a8";
    for (let x = 200; x < 560; x += 4) {
      g.fillRect(x, 324, 2, 2);
      g.fillRect(x, Math.round(524 - (x - 200) / 40), 2, 2);
    }
    const page = { path: join(tmp, "empty-lines.png"), width: 900, height: 1200 };
    writeFileSync(page.path, await c.encode("png"));
    const empty = (n: number, y: number, key: string): Graded => ({ exercise: "1", item: String(n), answer: "", verdict: "wrong", key, box: { x: 170 / 900, y: y / 1200, w: 390 / 900, h: 30 / 1200 } });
    const out = join(tmp, "empty-lines-out.png");
    await annotate({ page, items: [empty(1, 304, "unless the boat leaves before nine"), empty(2, 484, "unless the boat leaves before nine")], out });
    const p = await pixels(out);
    for (const y of [324, 520]) {
      expect(redIn(p, 198, y - 26, 562, y + 8)).toBeGreaterThan(300);
      expect(redIn(p, 90, y - 60, 194, y + 60)).toBe(0); // not over the word
      expect(redIn(p, 90, y + 12, 900, y + 90) + redIn(p, 90, y - 100, 900, y - 32)).toBe(0); // nor off the line
    }
    const short = overlaySvg({ width: 900, height: 1200, items: [{ ...empty(4, 300, "why they were hiding behind the cinema and what they hoped to find"), box: { x: 0.5, y: 0.25, w: 0.12, h: 0.025 } }] }, await fontMeasure("hand"));
    expect(keysOf(short.svg)[0]?.text).toMatch(/^4\. why they were/u);
  });

  it("ticks an answer on its own line: behind it, before it where print follows, over its end where there is no room; never beside another", async () => {
    const c = createCanvas(900, 1200);
    const g = c.getContext("2d");
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, 900, 1200);
    g.fillStyle = "#202020";
    const line = (y: number, x0: number, x1: number): void => {
      for (let x = x0; x < x1; x += 15) g.fillRect(x, y, 10, 26);
    };
    line(300, 100, 400); // typed, with room behind it
    line(342, 100, 805); // a letter circled in front of a printed sentence
    line(384, 4, 895); // a word in the middle of a full line
    line(426, 100, 805); // printed
    const page = { path: join(tmp, "own-line.png"), width: 900, height: 1200 };
    writeFileSync(page.path, await c.encode("png"));
    const right = (n: number, y: number, x0: number, x1: number): Graded => ({ exercise: "1", item: String(n), answer: "x", verdict: "right", key: "x", box: { x: x0 / 900, y: y / 1200, w: (x1 - x0) / 900, h: 26 / 1200 } });
    const out = join(tmp, "own-line-out.png");
    // The first place read ends inside the last word.
    await annotate({ page, items: [right(1, 300, 130, 388), right(2, 342, 100, 125), right(3, 384, 304, 389)], out });
    const p = await pixels(out);
    const own = [redIn(p, 395, 292, 450, 334), redIn(p, 55, 334, 100, 376), redIn(p, 355, 376, 420, 418)];
    for (const n of own) expect(n).toBeGreaterThan(40);
    expect(redIn(p, 0, 0, 900, 1200)).toBe(own.reduce((a, b) => a + b, 0));
  });

  it("escapes the text it draws", async () => {
    const svg = overlaySvg({ width: 900, height: 1200, items: [item(1, "wrong", { key: "<b>&" })] }, await fontMeasure("hand")).svg;
    expect(svg).toContain("&lt;b&gt;&amp;");
    expect(svg).not.toContain("<b>");
  });

  it("drops characters XML cannot carry, so the overlay still loads", async () => {
    const svg = overlaySvg({ width: 900, height: 1200, items: [item(1, "wrong", { key: "we\u0001n\uD800t\u001F" })], comment: "Tốt\u0007." }, await fontMeasure("hand")).svg;
    expect(svg).toContain(">went<");
    expect(svg).toContain(">Tốt.<");
    await expect(loadImage(Buffer.from(svg, "utf8"))).resolves.toBeDefined();
  });

  it("wraps long text to the width", async () => {
    const measure = await fontMeasure();
    const lines = wrapText("Em xem lại các câu cô đánh dấu nhé, nhất là phần chia động từ ở thì quá khứ đơn.", 30, 300, measure);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(measure(l, 30)).toBeLessThanOrEqual(300);
  });
});

/** True when the font's cmap (format 4, Windows Unicode) maps `cp` to a glyph. */
function cmapHas(font: Buffer, cp: number): boolean {
  const tables = font.readUInt16BE(4);
  let cmap = -1;
  for (let i = 0; i < tables; i++) if (font.toString("latin1", 12 + i * 16, 16 + i * 16) === "cmap") cmap = font.readUInt32BE(12 + i * 16 + 8);
  if (cmap < 0) return false;
  const subtables = font.readUInt16BE(cmap + 2);
  for (let i = 0; i < subtables; i++) {
    const rec = cmap + 4 + i * 8;
    const sub = cmap + font.readUInt32BE(rec + 4);
    if (font.readUInt16BE(rec) !== 3 || font.readUInt16BE(rec + 2) !== 1 || font.readUInt16BE(sub) !== 4) continue;
    const segX2 = font.readUInt16BE(sub + 6);
    const ends = sub + 14;
    const starts = ends + segX2 + 2;
    const deltas = starts + segX2;
    const ranges = deltas + segX2;
    for (let s = 0; s < segX2 / 2; s++) {
      const end = font.readUInt16BE(ends + s * 2);
      if (cp > end) continue;
      const start = font.readUInt16BE(starts + s * 2);
      if (cp < start) return false;
      const ro = font.readUInt16BE(ranges + s * 2);
      if (ro === 0) return ((cp + font.readInt16BE(deltas + s * 2)) & 0xffff) !== 0;
      const gi = font.readUInt16BE(ranges + s * 2 + ro + (cp - start) * 2);
      return gi !== 0;
    }
  }
  return false;
}

/** The rows with ink when `text` is drawn alone in the mark font. */
function inkRows(text: string): { top: number; bottom: number } {
  const c = createCanvas(120, 140);
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, 120, 140);
  g.fillStyle = "#000";
  g.font = `70px ${MARK_FONT}`;
  g.fillText(text, 20, 100);
  const d = g.getImageData(0, 0, 120, 140).data;
  let top = 140;
  let bottom = -1;
  for (let y = 0; y < 140; y++) {
    for (let x = 0; x < 120; x++) {
      if ((d[(y * 120 + x) * 4] ?? 255) < 128) {
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
  }
  return { top, bottom };
}

describe("annotate: the embedded font", () => {
  it("carries every Vietnamese letter and the marks", () => {
    const font = readFileSync(markFontPath());
    const letters = "ạảãầấậẩẫằắặẳẵẹẻẽềếệểễịỉĩọỏõồốộổỗờớợởỡụủũừứựửữỳỵỷỹđĐăâêôơưĂÂÊÔƠƯẠỆỰỲ✓✗?";
    const missing = [...letters].filter((ch) => !cmapHas(font, ch.codePointAt(0) ?? 0));
    expect(missing).toEqual([]);
    const hand = readFileSync(markFontPath("Mynerve.ttf"));
    expect([..."abcxyzABCXYZ0123456789.,'?!", ...letters].filter((ch) => !"✓✗".includes(ch) && !cmapHas(hand, ch.codePointAt(0) ?? 0))).toEqual([]);
    expect(readFileSync(join(dirname(markFontPath()), "LICENSE-Mynerve.txt"), "utf8")).toContain("SIL Open Font License");
    expect(readFileSync(join(dirname(markFontPath()), "LICENSE-DejaVu.txt"), "utf8")).toContain("Bitstream");
  });

  it("draws the marks above and below a letter (ệ has a circumflex and a dot under it)", async () => {
    await fontMeasure(); // registers the font
    expect([GlobalFonts.has(MARK_FONT), GlobalFonts.has(HAND_FONT)]).toEqual([true, true]);
    const e = inkRows("e");
    const dotted = inkRows("ệ");
    expect(dotted.top).toBeLessThan(e.top - 5);
    expect(dotted.bottom).toBeGreaterThan(e.bottom + 5);
  });

  it("passes its self-test", async () => {
    await expect(annotateSelfTest()).resolves.toBeUndefined();
  });
});
