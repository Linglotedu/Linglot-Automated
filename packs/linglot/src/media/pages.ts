/**
 * Pages from what a student sent (feature design §5.1 step 1): every photo upright (EXIF), straightened when that is
 * cheap, at most 2000 px on its long side, as JPEG; every PDF page rendered to PNG, at most `maxPdfPages` of them. Each
 * page carries a perceptual hash, so the same photo sent twice is graded once (`samePage`).
 *
 * Libraries: `@napi-rs/canvas` (Skia, prebuilt for Windows x64 and Linux x64 glibc, no install script) decodes, turns,
 * scales and encodes; `pdfjs-dist` (pure JS) draws PDF pages onto it. Both stay outside the single-file bundle
 * (scripts/build-release.mjs EXTERNALS) and are loaded only when a page is made, so a broken native piece stops
 * grading, never the bot. `pagesSelfTest` proves both in `self-test`.
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join } from "node:path";
import type { Canvas, Image } from "@napi-rs/canvas";

export type MediaIn = { path: string; mime: string };
export type PageFrom = { mediaPath: string; pdfPage?: number };
export type Page = { path: string; width: number; height: number; hash: string; from: PageFrom };

/** Why a piece of media gave no page. `index` is the media's place in the input, from 1 ("Ảnh 2"). */
export type PageErrorCode = "unreadable" | "unsupported" | "too-small" | "pdf-too-long";
export type PageError = {
  error: {
    code: PageErrorCode;
    index: number;
    /** A fragment the grading feature puts in its one line to the student, e.g. "Ảnh 2: <vi>, em chụp lại giúp anh nhé". */
    vi: string;
    en: string;
    /** For "pdf-too-long": how many pages the file has and how many were read. */
    pages?: number;
    limit?: number;
  };
  from: PageFrom;
};
export type PageResult = Page | PageError;

export type PagesOptions = {
  /** Where the page files go. Default: a `pages` folder beside each source file. */
  outDir?: string;
  /** Setting `grading.maxPdfPages`. */
  maxPdfPages?: number;
  /** Longest side of a page, in pixels. */
  maxSide?: number;
  /** A photo whose short side is below this cannot be read reliably. */
  minSide?: number;
};

export const PAGE_DEFAULTS = { maxPdfPages: 10, maxSide: 2000, minSide: 480 } as const;

type Settled = Required<Omit<PagesOptions, "outDir">>;

export const isPage = (r: PageResult): r is Page => !("error" in r);

type CanvasLib = typeof import("@napi-rs/canvas");
type PdfLib = typeof import("pdfjs-dist/legacy/build/pdf.mjs");

let canvasLib: Promise<CanvasLib> | undefined;
let pdfLib: Promise<PdfLib> | undefined;
const loadCanvas = (): Promise<CanvasLib> => (canvasLib ??= import("@napi-rs/canvas"));
const loadPdf = (): Promise<PdfLib> => (pdfLib ??= import("pdfjs-dist/legacy/build/pdf.mjs"));

/** The folders pdfjs reads fonts, colour profiles and decoders from (with the trailing slash it requires). */
function pdfDataUrls(): { standardFontDataUrl: string; cMapUrl: string; wasmUrl: string; iccUrl: string } {
  const root = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")).replaceAll("\\", "/");
  return { standardFontDataUrl: `${root}/standard_fonts/`, cMapUrl: `${root}/cmaps/`, wasmUrl: `${root}/wasm/`, iccUrl: `${root}/iccs/` };
}

const REASONS: Record<Exclude<PageErrorCode, "pdf-too-long">, { vi: string; en: string }> = {
  unreadable: { vi: "tệp không mở được", en: "the file could not be opened" },
  unsupported: { vi: "loại tệp này không đọc được (chỉ đọc ảnh hoặc PDF)", en: "this kind of file cannot be read (only photos and PDFs)" },
  "too-small": { vi: "ảnh nhỏ quá, không đọc rõ chữ", en: "the photo is too small to read" },
};

function failure(code: Exclude<PageErrorCode, "pdf-too-long">, index: number, mediaPath: string): PageError {
  return { error: { code, index, ...REASONS[code] }, from: { mediaPath } };
}

function tooLong(index: number, mediaPath: string, pages: number, limit: number): PageError {
  return {
    error: {
      code: "pdf-too-long", index, pages, limit,
      vi: `tệp PDF có ${pages} trang, chỉ ${limit} trang đầu được chấm`,
      en: `the PDF has ${pages} pages; only the first ${limit} are graded`,
    },
    from: { mediaPath },
  };
}

const isPdf = (m: MediaIn, head: Buffer): boolean => m.mime === "application/pdf" || head.subarray(0, 5).toString("latin1") === "%PDF-";

/** Pages of every piece of media, in order: a photo gives one page, a PDF one per page (up to the limit). */
export async function pagesOf(media: MediaIn[], o: PagesOptions = {}): Promise<PageResult[]> {
  const opts = { ...PAGE_DEFAULTS, ...o };
  const out: PageResult[] = [];
  for (const [i, m] of media.entries()) {
    const index = i + 1;
    let bytes: Buffer;
    try {
      bytes = await readFile(m.path);
    } catch {
      out.push(failure("unreadable", index, m.path));
      continue;
    }
    const dir = o.outDir ?? join(dirname(m.path), "pages");
    const stem = `${basename(m.path, extname(m.path))}-${createHash("sha256").update(m.path).digest("hex").slice(0, 8)}`;
    if (isPdf(m, bytes)) out.push(...(await pdfPages(bytes, m.path, index, dir, stem, opts)));
    else if (m.mime.startsWith("image/") || m.mime === "application/octet-stream") out.push(await photoPage(bytes, m.path, index, dir, stem, opts));
    else out.push(failure("unsupported", index, m.path));
  }
  return out;
}

async function photoPage(bytes: Buffer, mediaPath: string, index: number, dir: string, stem: string, o: Settled): Promise<PageResult> {
  const lib = await loadCanvas();
  let img: Image;
  try {
    img = await lib.loadImage(bytes); // Skia applies the EXIF orientation: width and height are as the photo is seen
  } catch {
    return failure("unreadable", index, mediaPath);
  }
  if (img.width === 0 || img.height === 0) return failure("unreadable", index, mediaPath);
  if (Math.min(img.width, img.height) < o.minSide) return failure("too-small", index, mediaPath);
  const scale = Math.min(1, o.maxSide / Math.max(img.width, img.height));
  const width = Math.round(img.width * scale);
  const height = Math.round(img.height * scale);
  const angle = skewAngle(lib, img);
  const canvas = lib.createCanvas(width, height);
  const g = canvas.getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, width, height);
  g.translate(width / 2, height / 2);
  g.rotate((-angle * Math.PI) / 180);
  g.drawImage(img, -width / 2, -height / 2, width, height);
  const path = join(dir, `${stem}.jpg`);
  await mkdir(dir, { recursive: true });
  await writeFile(path, await canvas.encode("jpeg", 88));
  return { path, width, height, hash: inkHash(lib, canvas), from: { mediaPath } };
}

async function pdfPages(bytes: Buffer, mediaPath: string, index: number, dir: string, stem: string, o: Settled): Promise<PageResult[]> {
  const [lib, pdfjs] = await Promise.all([loadCanvas(), loadPdf()]);
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), ...pdfDataUrls(), verbosity: pdfjs.VerbosityLevel.ERRORS });
  try {
    let doc;
    try {
      doc = await task.promise;
    } catch {
      return [failure("unreadable", index, mediaPath)];
    }
    const out: PageResult[] = [];
    const count = Math.min(doc.numPages, o.maxPdfPages);
    await mkdir(dir, { recursive: true });
    for (let n = 1; n <= count; n++) {
      try {
        const page = await doc.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: o.maxSide / Math.max(base.width, base.height) });
        const canvas = lib.createCanvas(Math.round(viewport.width), Math.round(viewport.height));
        const g = canvas.getContext("2d");
        g.fillStyle = "#ffffff";
        g.fillRect(0, 0, canvas.width, canvas.height);
        // pdfjs draws on any object with the browser canvas API; @napi-rs/canvas is the one it uses itself in Node.
        await page.render({ canvas, viewport }).promise;
        page.cleanup();
        const path = join(dir, `${stem}-p${n}.png`);
        await writeFile(path, await canvas.encode("png"));
        out.push({ path, width: canvas.width, height: canvas.height, hash: inkHash(lib, canvas), from: { mediaPath, pdfPage: n } });
      } catch {
        out.push({ ...failure("unreadable", index, mediaPath), from: { mediaPath, pdfPage: n } });
      }
    }
    if (doc.numPages > o.maxPdfPages) out.push(tooLong(index, mediaPath, doc.numPages, o.maxPdfPages));
    return out;
  } finally {
    await task.destroy();
  }
}

/** Grey levels (0 dark … 255 light) of an image drawn at `w` × `h`, rotated by `deg` around its centre on white. */
function grey(lib: CanvasLib, src: Image | Canvas, w: number, h: number, deg = 0): Uint8Array {
  const c = lib.createCanvas(w, h);
  const g = c.getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, w, h);
  if (deg !== 0) {
    g.translate(w / 2, h / 2);
    g.rotate((deg * Math.PI) / 180);
    g.translate(-w / 2, -h / 2);
  }
  g.drawImage(src, 0, 0, w, h);
  const rgba = g.getImageData(0, 0, w, h).data;
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = (rgba[i * 4]! * 299 + rgba[i * 4 + 1]! * 587 + rgba[i * 4 + 2]! * 114) / 1000;
  return out;
}

const SKEW_SIDE = 600;
const SKEW_MAX_DEG = 6;
const SKEW_STEP_DEG = 0.5;

/**
 * How many degrees the lines of text lean (clockwise positive), from a small grey copy: the angle at which the rows of
 * ink are sharpest (the largest spread of dark pixels per row). 0 when no angle is clearly better than none, so a
 * photo without lines of text is never turned.
 */
export function skewAngle(lib: CanvasLib, src: Image | Canvas): number {
  const s = SKEW_SIDE / Math.max(src.width, src.height);
  const w = Math.max(1, Math.round(src.width * s));
  const h = Math.max(1, Math.round(src.height * s));
  const sharpness = (deg: number): number => {
    const px = grey(lib, src, w, h, -deg);
    let sum = 0;
    let sq = 0;
    for (let y = 0; y < h; y++) {
      let dark = 0;
      for (let x = 0; x < w; x++) if (px[y * w + x]! < 128) dark++;
      sum += dark;
      sq += dark * dark;
    }
    const mean = sum / h;
    return sq / h - mean * mean;
  };
  const flat = sharpness(0);
  let best = 0;
  let bestScore = flat;
  for (let deg = -SKEW_MAX_DEG; deg <= SKEW_MAX_DEG; deg += SKEW_STEP_DEG) {
    if (deg === 0) continue;
    const score = sharpness(deg);
    if (score > bestScore) {
      best = deg;
      bestScore = score;
    }
  }
  return bestScore > flat * 1.15 ? best : 0;
}

const HASH_GRID = 32;

/**
 * A perceptual hash: the page cut into 32 × 32 blocks, one bit per block that holds ink (clearly darker than the
 * paper). Re-encoding or resizing the same photo changes only a few borderline blocks; another page moves many.
 * 1024 bits as 256 hex digits.
 */
function inkHash(lib: CanvasLib, src: Canvas): string {
  const px = grey(lib, src, HASH_GRID, HASH_GRID);
  const paper = [...px].sort((a, b) => a - b)[Math.floor(px.length * 0.9)]!;
  const bits = new Uint8Array(px.length / 8);
  for (let i = 0; i < px.length; i++) if (px[i]! < paper * 0.95) bits[i >> 3]! |= 1 << (7 - (i & 7));
  return Buffer.from(bits).toString("hex");
}

const SAME_MAX_BITS = 40; // of 1024
const SAME_MAX_ASPECT = 0.03;

/** True when two pages are the same picture (a re-sent photo, the same PDF page): close hashes and the same shape. */
export function samePage(a: Page, b: Page): boolean {
  if (a.hash.length !== b.hash.length) return false;
  const ra = a.width / a.height;
  const rb = b.width / b.height;
  if (Math.abs(ra - rb) / Math.max(ra, rb) > SAME_MAX_ASPECT) return false;
  const x = Buffer.from(a.hash, "hex");
  const y = Buffer.from(b.hash, "hex");
  let diff = 0;
  for (let i = 0; i < x.length; i++) {
    let v = x[i]! ^ y[i]!;
    while (v) {
      diff += v & 1;
      v >>= 1;
    }
  }
  return diff <= SAME_MAX_BITS;
}

/**
 * Draws a sample photo and a two-page PDF in a temporary folder and makes pages of them: proves the image and PDF
 * libraries load and work on this machine (self-test runs it on the release bundle and in the Docker image).
 */
export async function pagesSelfTest(): Promise<void> {
  const lib = await loadCanvas();
  const dir = await mkdtemp(join(tmpdir(), "linglot-pages-"));
  try {
    const c = lib.createCanvas(900, 1200);
    const g = c.getContext("2d");
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, 900, 1200);
    g.fillStyle = "#000000";
    for (let y = 100; y < 1100; y += 60) g.fillRect(80, y, 700, 12);
    const photo = join(dir, "sample.jpg");
    await writeFile(photo, await c.encode("jpeg", 90));
    const pdf = join(dir, "sample.pdf");
    await writeFile(pdf, samplePdf(2));
    const got = await pagesOf([{ path: photo, mime: "image/jpeg" }, { path: pdf, mime: "application/pdf" }], { outDir: join(dir, "pages") });
    const pages = got.filter(isPage);
    if (pages.length !== 3) throw new Error(`expected 3 pages from the sample photo and PDF, got ${pages.length}: ${JSON.stringify(got.filter((r) => !isPage(r)))}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** A minimal PDF of `n` A4 pages, each with a black bar at a different place (no fonts needed). */
export function samplePdf(n: number): Buffer {
  const objs: string[] = [];
  const kids: string[] = [];
  objs[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  for (let i = 0; i < n; i++) {
    const p = 3 + 2 * i;
    const s = p + 1;
    kids.push(`${p} 0 R`);
    const stream = `0 0 0 rg 60 ${760 - (i % 12) * 55} ${120 + (i % 7) * 60} 30 re f 60 ${300 - (i % 5) * 40} 400 ${20 + i * 3} re f`;
    objs[p] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${s} 0 R >>`;
    objs[s] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  }
  objs[2] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${n} >>`;
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let k = 1; k < objs.length; k++) {
    offsets.push(body.length);
    body += `${k} 0 obj\n${objs[k]}\nendobj\n`;
  }
  const xref = body.length;
  body += `xref\n0 ${objs.length}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  body += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}
