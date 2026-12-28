import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas, loadImage, type Canvas } from "@napi-rs/canvas";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asSquare, imageSize, isPage, offSquare, pagesOf, pdfOpenOptions, photoFormat, pagesSelfTest, samePage, samplePdf, skewAngle, lieOf, turnPage, type Page, type PageError } from "./pages.js";
import * as canvasLib from "@napi-rs/canvas";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "pages-test-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A drawn workbook page: ruled answer lines and blocks of "words" placed from a seed, a black mark top-left. */
function workbookPage(seed: number, w = 1200, h = 1600): Canvas {
  const c = createCanvas(w, h);
  const g = c.getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, w, h);
  g.fillStyle = "#000000";
  g.fillRect(40, 40, 120, 120);
  let r = seed;
  const rand = (): number => ((r = (r * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let y = 240; y < h - 80; y += 70) {
    for (let x = 80; x < w - 160; ) {
      const word = 40 + Math.floor(rand() * 160);
      if (rand() > 0.3) g.fillRect(x, y, word, 22);
      x += word + 30;
    }
  }
  return c;
}

/** The canvas turned a quarter clockwise in its pixels (how a phone stores a portrait shot taken sideways). */
function turnedClockwise(src: Canvas): Canvas {
  const c = createCanvas(src.height, src.width);
  const g = c.getContext("2d");
  g.translate(src.height, 0);
  g.rotate(Math.PI / 2);
  g.drawImage(src, 0, 0);
  return c;
}

/** An APP1 EXIF segment holding only the orientation tag. */
function exifOrientation(o: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write("MM", 0, "latin1");
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8);
  tiff.writeUInt16BE(0x0112, 10);
  tiff.writeUInt16BE(3, 12);
  tiff.writeUInt32BE(1, 14);
  tiff.writeUInt16BE(o, 18);
  const body = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const head = Buffer.alloc(4);
  head.writeUInt16BE(0xffe1, 0);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
}

async function save(name: string, bytes: Buffer): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, bytes);
  return path;
}

const darkAt = async (path: string, x: number, y: number): Promise<boolean> => {
  const img = await loadImage(path);
  const c = createCanvas(img.width, img.height);
  const g = c.getContext("2d");
  g.drawImage(img, 0, 0);
  const d = g.getImageData(x, y, 1, 1).data;
  return d[0]! < 100;
};

describe("pagesOf: photos", () => {
  it("turns a sideways photo upright from its EXIF orientation", async () => {
    const stored = turnedClockwise(workbookPage(1)); // landscape pixels, mark now at the top right
    const jpg = await stored.encode("jpeg", 90);
    // Orientation 8: the viewer turns it a quarter anticlockwise to show it, so the mark comes back to the top left.
    const path = await save("sideways.jpg", Buffer.concat([jpg.subarray(0, 2), exifOrientation(8), jpg.subarray(2)]));
    const [page] = await pagesOf([{ path, mime: "image/jpeg" }], { outDir: join(dir, "out") });
    expect(page && isPage(page)).toBe(true);
    const p = page as Page;
    expect(p.height).toBeGreaterThan(p.width);
    expect(p.path.endsWith(".jpg")).toBe(true);
    expect(await darkAt(p.path, Math.round(p.width * 0.08), Math.round(p.height * 0.06))).toBe(true);
    expect(await darkAt(p.path, Math.round(p.width * 0.92), Math.round(p.height * 0.06))).toBe(false);
  });

  it("keeps the long side at 2000 px or less", async () => {
    const path = await save("big.jpg", await workbookPage(2, 3000, 4000).encode("jpeg", 85));
    const [page] = await pagesOf([{ path, mime: "image/jpeg" }], { outDir: join(dir, "out") });
    expect(page && isPage(page) && [page.width, page.height]).toEqual([1500, 2000]);
  });

  it("enlarges a small photo until its short side has 1000 px, never past the longest side", async () => {
    const sizeOf = async (name: string, w: number, h: number): Promise<unknown> => {
      const path = await save(`${name}.jpg`, await workbookPage(7, w, h).encode("jpeg", 90));
      const [page] = await pagesOf([{ path, mime: "image/jpeg" }], { outDir: join(dir, "out") });
      return page && isPage(page) && [page.width, page.height];
    };
    expect(await sizeOf("cut-out", 516, 444)).toEqual([1162, 1000]);
    expect(await sizeOf("strip", 600, 60)).toEqual([2000, 200]);
    expect(await sizeOf("phone", 1080, 1440)).toEqual([1080, 1440]);
  });

  it("recognises the same photo sent twice, even re-encoded smaller, and tells two pages apart", async () => {
    const a = await save("a.jpg", await workbookPage(3).encode("jpeg", 92));
    const smaller = createCanvas(900, 1200);
    smaller.getContext("2d").drawImage(workbookPage(3), 0, 0, 900, 1200);
    const again = await save("a-again.jpg", await smaller.encode("jpeg", 60));
    const b = await save("b.jpg", await workbookPage(4).encode("jpeg", 92));
    const pages = (await pagesOf([a, again, b].map((path) => ({ path, mime: "image/jpeg" })), { outDir: join(dir, "out") })).filter(isPage);
    expect(pages).toHaveLength(3);
    const [pa, pa2, pb] = pages as [Page, Page, Page];
    expect(samePage(pa, pa2)).toBe(true);
    expect(samePage(pa, pb)).toBe(false);
    expect(samePage(pa2, pb)).toBe(false);
  });

  it("straightens a page photographed at a slant", () => {
    const page = workbookPage(5);
    const slanted = createCanvas(page.width, page.height);
    const g = slanted.getContext("2d");
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, page.width, page.height);
    g.translate(page.width / 2, page.height / 2);
    g.rotate((3 * Math.PI) / 180);
    g.drawImage(page, -page.width / 2, -page.height / 2);
    const lean = skewAngle(canvasLib, slanted);
    expect(Math.abs(Math.abs(lean) - 3)).toBeLessThanOrEqual(0.5);
    expect(skewAngle(canvasLib, page)).toBe(0);
  });

  it("names a corrupt, a too small and an unsupported file instead of a page", async () => {
    const corrupt = await save("corrupt.jpg", Buffer.from("not a photo at all"));
    const tiny = await save("tiny.jpg", await workbookPage(6, 90, 120).encode("jpeg", 90));
    const doc = await save("notes.docx", Buffer.from("PK\u0003\u0004"));
    const missing = join(dir, "gone.jpg");
    const got = await pagesOf(
      [{ path: corrupt, mime: "image/jpeg" }, { path: tiny, mime: "image/jpeg" }, { path: doc, mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }, { path: missing, mime: "image/jpeg" }],
      { outDir: join(dir, "out") },
    );
    expect(got.map((r) => (isPage(r) ? "page" : `${r.error.code}#${r.error.index}`))).toEqual(["unreadable#1", "too-small#2", "unsupported#3", "unreadable#4"]);
    for (const r of got as PageError[]) expect(r.error.vi.length > 0 && r.error.en.length > 0).toBe(true);
  });
});

describe("pagesOf: untrusted files", () => {
  /** A PNG that is only a header claiming `w` × `h` pixels (and no image data worth decoding). */
  function pngHeader(w: number, h: number): Buffer {
    const ihdr = Buffer.alloc(25);
    ihdr.writeUInt32BE(13, 0);
    ihdr.write("IHDR", 4, "latin1");
    ihdr.writeUInt32BE(w, 8);
    ihdr.writeUInt32BE(h, 12);
    ihdr[16] = 8;
    ihdr[17] = 6;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr, Buffer.alloc(64)]);
  }

  it("reads width and height from the header of each photo format without decoding it", async () => {
    const c = workbookPage(7, 640, 480);
    expect(imageSize(await c.encode("jpeg", 80))).toEqual({ width: 640, height: 480 });
    expect(imageSize(await c.encode("png"))).toEqual({ width: 640, height: 480 });
    expect(imageSize(await c.encode("webp", 80))).toEqual({ width: 640, height: 480 });
    expect(imageSize(pngHeader(50_000, 50_000))).toEqual({ width: 50_000, height: 50_000 });
    expect(imageSize(Buffer.from("not a photo at all, just some words"))).toBeUndefined();
  });

  it("refuses a photo whose header claims more than 40 megapixels before decoding it", async () => {
    // The file holds no image data: had it been decoded it would be "unreadable". "too-large" means the header alone
    // decided, before any decoding.
    const bomb = await save("bomb.png", pngHeader(50_000, 50_000));
    const got = await pagesOf([{ path: bomb, mime: "image/png" }], { outDir: join(dir, "out") });
    expect(got.map((r) => (isPage(r) ? "page" : r.error.code))).toEqual(["too-large"]);
    const fine = await save("fine.png", pngHeader(6_000, 6_000));
    const read = await pagesOf([{ path: fine, mime: "image/png" }], { outDir: join(dir, "out") });
    expect(read.map((r) => (isPage(r) ? "page" : r.error.code))).toEqual(["unreadable"]);
  });

  it("a GIF, BMP, TIFF or HEIC that is cut off is refused, never half drawn", async () => {
    const c = workbookPage(9, 640, 480);
    expect(photoFormat(await c.encode("jpeg", 80))).toBe("jpeg");
    expect(photoFormat(await c.encode("png"))).toBe("png");
    expect(photoFormat(await c.encode("webp", 80))).toBe("webp");
    const bmp = Buffer.alloc(64);
    bmp.write("BM", 0, "latin1");
    bmp.writeInt32LE(14, 14);
    bmp.writeInt32LE(640, 18);
    bmp.writeInt32LE(480, 22);
    const files = [
      await save("a.gif", Buffer.concat([Buffer.from("GIF89a", "latin1"), Buffer.alloc(64)])),
      await save("b.bmp", bmp),
      await save("c.tif", Buffer.concat([Buffer.from("II*\0", "latin1"), Buffer.alloc(64)])),
      await save("d.heic", Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic", "latin1"), Buffer.alloc(64)])),
    ];
    const got = await pagesOf(files.map((path) => ({ path, mime: "image/x" })), { outDir: join(dir, "out") });
    expect(got.map((r) => (isPage(r) ? "page" : r.error.code))).toEqual(["unreadable", "unreadable", "unreadable", "unreadable"]);
  });

  it("opens PDFs with native memory bounded: no embedded image or canvas over 40 megapixels", () => {
    expect(pdfOpenOptions(40_000_000)).toEqual({ isEvalSupported: false, disableFontFace: true, maxImageSize: 40_000_000, canvasMaxAreaInBytes: 160_000_000 });
  });

  it("refuses a file larger than the limit without reading it", async () => {
    const path = await save("heavy.jpg", await workbookPage(8).encode("jpeg", 90));
    const got = await pagesOf([{ path, mime: "image/jpeg" }], { outDir: join(dir, "out"), maxBytes: 1000 });
    expect(got.map((r) => (isPage(r) ? "page" : r.error.code))).toEqual(["too-large"]);
  });

  it("abandons a PDF that takes longer than the time limit to draw, and stops its worker", async () => {
    const path = await save("slow.pdf", samplePdf(10));
    const started = Date.now();
    const got = await pagesOf([{ path, mime: "application/pdf" }], { outDir: join(dir, "slow"), pdfTimeoutMs: 1 });
    expect(got.map((r) => (isPage(r) ? "page" : r.error.code))).toEqual(["too-heavy"]);
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});

describe("pagesOf: PDFs", () => {
  it("gives one PNG page per page of a 3-page PDF, in order", async () => {
    const path = await save("three.pdf", samplePdf(3));
    const got = await pagesOf([{ path, mime: "application/pdf" }], { outDir: join(dir, "out") });
    expect(got.every(isPage)).toBe(true);
    const pages = got as Page[];
    expect(pages.map((p) => p.from)).toEqual([1, 2, 3].map((pdfPage) => ({ mediaPath: path, pdfPage })));
    for (const p of pages) {
      expect(p.path.endsWith(".png")).toBe(true);
      expect(Math.max(p.width, p.height)).toBe(2000);
    }
    expect(samePage(pages[0]!, pages[1]!)).toBe(false);
  });

  it("stops an 11-page PDF at 10 pages and says so", async () => {
    const path = await save("eleven.pdf", samplePdf(11));
    const got = await pagesOf([{ path: join(dir, "missing.jpg"), mime: "image/jpeg" }, { path, mime: "application/octet-stream" }], { outDir: join(dir, "out") });
    expect(got.filter(isPage)).toHaveLength(10);
    const last = got.at(-1) as PageError;
    expect(last.error).toMatchObject({ code: "pdf-too-long", index: 2, pages: 11, limit: 10 });
    expect(last.error.vi).toContain("11 trang");
  });

  it("counts a book and opens none of it, however many pages were asked for", async () => {
    const path = await save("book.pdf", samplePdf(41));
    const got = await pagesOf([{ path, mime: "application/pdf" }], { outDir: join(dir, "out"), maxPdfPages: 3 });
    expect(got).toEqual([{ error: expect.objectContaining({ code: "book", index: 1, pages: 41 }) as unknown, from: { mediaPath: path } }]);
  });

  it("names a corrupt PDF", async () => {
    const path = await save("broken.pdf", Buffer.from("%PDF-1.4\nnothing here"));
    const got = await pagesOf([{ path, mime: "application/pdf" }], { outDir: join(dir, "out") });
    expect(got).toHaveLength(1);
    expect(isPage(got[0]!) ? "page" : got[0]!.error.code).toBe("unreadable");
  });
});

it("self-test draws a sample photo and PDF and reads them", async () => {
  await expect(pagesSelfTest()).resolves.toBeUndefined();
});

it("the Linglot pack's self-test covers the pages and the JPEG XL decoder, so `self-test` (release and Docker) loads every library", async () => {
  const { createLinglotPack } = await import("../index.js");
  const pack = createLinglotPack();
  await expect(pack.selfTest?.()).resolves.toBeUndefined();
  expect(pack.convertMedia).toBeDefined();
}, 90_000);

describe("asSquare", () => {
  it("puts white paper below a picture that is wider than high, and says what a place there is on the picture; any other stays as it is", async () => {
    const save = async (name: string, w: number, h: number): Promise<string> => {
      const c = createCanvas(w, h);
      const g = c.getContext("2d");
      g.fillStyle = "#3060a0";
      g.fillRect(0, 0, w, h);
      await writeFile(join(dir, name), await c.encode("jpeg", 90));
      return join(dir, name);
    };
    const { path, high } = await asSquare(await save("wide.jpg", 400, 100));
    const img = await loadImage(path);
    expect([img.width, img.height, high]).toEqual([400, 400, 0.25]);
    const c = createCanvas(400, 400);
    c.getContext("2d").drawImage(img, 0, 0);
    const red = (y: number): number => c.getContext("2d").getImageData(200, y, 1, 1).data[0] ?? 0;
    expect([red(90) < 80, red(110) > 240, red(390) > 240]).toEqual([true, true, true]);
    // Half way down the picture; a corner; a place that reaches into the white.
    expect(offSquare([100, 300, 125, 600], high)).toEqual([400, 300, 500, 600]);
    expect(offSquare([250, 1000], high)).toEqual([1000, 1000]);
    expect(offSquare([200, 0, 300, 500], high)).toEqual([800, 0, 1000, 500]);
    const tall = await save("tall.jpg", 300, 400);
    expect(await asSquare(tall)).toEqual({ path: tall, high: 1 });
  });
});

describe("turnPage", () => {
  /** The corner a page's black square sits in. */
  const corner = async (path: string): Promise<string> => {
    const img = await loadImage(path);
    const g = createCanvas(img.width, img.height).getContext("2d");
    g.drawImage(img, 0, 0);
    const dark = (x: number, y: number): boolean => (g.getImageData(x, y, 1, 1).data[0] ?? 255) < 100;
    return `${dark(100, 100) ? "top-left" : ""}${dark(img.width - 100, 100) ? "top-right" : ""}${dark(100, img.height - 100) ? "bottom-left" : ""}${dark(img.width - 100, img.height - 100) ? "bottom-right" : ""}`;
  };

  it("puts a page lying on its side, or upside down, the right way up", async () => {
    const up = workbookPage(5);
    const path = join(dir, "lying.png");
    // Turned clockwise, the text's top is on the right; three times, on the left.
    let c = up;
    for (const [top, size] of [["right", [1200, 1600]], ["bottom", [1200, 1600]], ["left", [1200, 1600]]] as const) {
      c = turnedClockwise(c);
      await writeFile(path, await c.encode("png"));
      const [page] = await pagesOf([{ path, mime: "image/png" }], { outDir: join(dir, `lying-${top}`) });
      const turned = await turnPage(page as Page, top);
      expect([turned.width, turned.height], top).toEqual(size);
      expect(await corner(turned.path), top).toBe("top-left");
    }
    // Told from the picture: only the two quarter turns lie on their side.
    c = up;
    for (const side of [false, true, false, true]) {
      await writeFile(path, await c.encode("png"));
      expect(await lieOf({ path })).toBe(side ? "side" : "upright");
      c = turnedClockwise(c);
    }
    const same: Page = { path, width: 1, height: 1, hash: "", from: { mediaPath: path } };
    expect(await turnPage(same, "top")).toBe(same);
  });
});
