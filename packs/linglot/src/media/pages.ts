/**
 * Pages from what people send: every photo upright (EXIF), straightened when that is cheap, at most 2000 px on its long
 * side, as JPEG; every PDF page rendered to PNG, at most `maxPdfPages` of them.
 *
 * Libraries: `@napi-rs/canvas` (Skia, prebuilt for Windows x64 and Linux x64 glibc, no install script) decodes, turns,
 * scales and encodes; `pdfjs-dist` (pure JS) draws PDF pages onto it. Both stay outside the single-file bundle
 * (scripts/build-release.mjs EXTERNALS) and are loaded only when a page is made, so a broken native piece stops
 * the reading of files, never the bot. `pagesSelfTest` proves both in `self-test`.
 *
 * What people send is untrusted. A file over `maxBytes` is refused before it is read; a photo's width and height are
 * read from its header and one over `maxPixels` is refused before it is decoded (a decompression bomb never reaches
 * Skia); a format whose header is not known is never decoded. A PDF is drawn in a worker thread with pdfjs's eval and
 * font loading off, a heap limit (`pdfMemoryMb`) and a time limit (`pdfTimeoutMs`): past either the worker is stopped,
 * and the pages it had drawn by then are what is read. A file of more than `bookFrom` pages is a book: it is counted, and no page of it is opened,
 * whoever asks (chat, homework).
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { MAX_FILE_BYTES } from "@linglot/core";
import type { Canvas, Image } from "@napi-rs/canvas";
import { openDocumentFile, type Refused } from "./documents.js";
import { drawDocument } from "./draw-document.js";
import { openPhoto, photoKind, tiffPages } from "./photos.js";

type MediaIn = { path: string; mime: string };
type PageFrom = { mediaPath: string; pdfPage?: number };
export type Page = { path: string; width: number; height: number; from: PageFrom };

/** Why a piece of media gave no page. `index` is the media's place in the input, from 1 ("Ảnh 2"). */
type PageErrorCode = "unreadable" | "unsupported" | "too-small" | "too-large" | "too-heavy" | "pdf-too-long" | "book" | Exclude<Refused, "unknown" | "too-large">;
export type PageError = {
  error: {
    code: PageErrorCode;
    index: number;
    /** Words for an answer: "tệp có mật khẩu, bỏ mật khẩu rồi gửi lại". */
    vi: string;
    en: string;
    /** For "pdf-too-long" and "book": how many pages the file has; `limit`: how many of them were read ("pdf-too-long"). */
    pages?: number;
    limit?: number;
  };
  from: PageFrom;
};
export type PageResult = Page | PageError;

type PagesOptions = {
  /** Where the page files go. Default: a `pages` folder beside each source file. */
  outDir?: string;
  /** So many pages of one file are made, the first ones. */
  maxPdfPages?: number;
  /** A file with more pages than this is a book: none of its pages is opened. */
  bookFrom?: number;
  /** Longest side of a page, in pixels. */
  maxSide?: number;
  /** A photo is enlarged until its short side has this many pixels: small writing is read better. */
  smallSide?: number;
  /** A photo whose long side is below this holds no line anybody could read. */
  minSide?: number;
  /** A file larger than this is refused before it is read. */
  maxBytes?: number;
  /** A photo with more pixels than this (read from its header) is refused before it is decoded. */
  maxPixels?: number;
  /** How long one PDF may take to draw, all its pages together; past it only the pages drawn by then are read. */
  pdfTimeoutMs?: number;
  /** The heap limit of the worker that draws a PDF; past it the file is abandoned. */
  pdfMemoryMb?: number;
};

const PAGE_DEFAULTS = {
  maxPdfPages: 10,
  bookFrom: 40,
  maxSide: 2000,
  smallSide: 1000,
  minSide: 150,
  maxBytes: MAX_FILE_BYTES,
  maxPixels: 40_000_000,
  pdfTimeoutMs: 180_000,
  pdfMemoryMb: 512,
} as const;

type Settled = Required<Omit<PagesOptions, "outDir">>;

export const isPage = (r: PageResult): r is Page => !("error" in r);

type CanvasLib = typeof import("@napi-rs/canvas");

let canvasLib: Promise<CanvasLib> | undefined;
const loadCanvas = (): Promise<CanvasLib> => (canvasLib ??= import("@napi-rs/canvas"));

/** The folders pdfjs reads fonts, colour profiles and decoders from (with the trailing slash it requires). */
function pdfDataUrls(): { standardFontDataUrl: string; cMapUrl: string; wasmUrl: string; iccUrl: string } {
  const root = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")).replaceAll("\\", "/");
  return { standardFontDataUrl: `${root}/standard_fonts/`, cMapUrl: `${root}/cmaps/`, wasmUrl: `${root}/wasm/`, iccUrl: `${root}/iccs/` };
}

const REASONS: Record<Exclude<PageErrorCode, "pdf-too-long" | "book">, { vi: string; en: string }> = {
  unreadable: { vi: "tệp không mở được", en: "the file could not be opened" },
  unsupported: { vi: "loại tệp này chưa mở được (mở được ảnh, PDF, Word, Excel, PowerPoint)", en: "this kind of file cannot be opened (photos, PDF, Word, Excel and PowerPoint can)" },
  password: { vi: "tệp có mật khẩu, bỏ mật khẩu rồi gửi lại", en: "the file has a password; please send it without one" },
  "old-office": { vi: "tệp Excel hoặc PowerPoint kiểu cũ (.xls, .ppt), lưu lại thành .xlsx, .pptx hoặc PDF rồi gửi", en: "an old Excel or PowerPoint file (.xls, .ppt); please save it as .xlsx, .pptx or PDF" },
  archive: { vi: "tệp nén này chưa mở được (chỉ mở được .zip), gửi từng tệp bên trong", en: "this kind of archive cannot be opened (only .zip); please send the files inside" },
  sound: { vi: "tệp âm thanh, chưa nghe được", en: "a sound file, which cannot be listened to yet" },
  video: { vi: "tệp video, chưa xem được", en: "a video, which cannot be watched yet" },
  empty: { vi: "tệp không có chữ hay ảnh nào", en: "the file has no text or picture in it" },
  "too-small": { vi: "ảnh nhỏ quá, không đọc rõ chữ", en: "the photo is too small to read" },
  "too-large": { vi: "tệp lớn quá, không mở được", en: "the file is too large to open" },
  "too-heavy": { vi: "tệp nặng quá, mở lâu quá nên phải bỏ", en: "the file took too long or too much memory to open, so it was dropped" },
};

function failure(code: Exclude<PageErrorCode, "pdf-too-long" | "book">, index: number, mediaPath: string): PageError {
  return { error: { code, index, ...REASONS[code] }, from: { mediaPath } };
}

function tooLong(index: number, mediaPath: string, pages: number, limit: number): PageError {
  return {
    error: {
      code: "pdf-too-long", index, pages, limit,
      vi: `tệp có ${pages} trang, chỉ ${limit} trang đầu được xem`,
      en: `the file has ${pages} pages; only the first ${limit} are read`,
    },
    from: { mediaPath },
  };
}

/** What a file with too many pages gives instead of them. */
const wholeBook = (index: number, mediaPath: string, pages: number): PageError => ({
  error: { code: "book", index, pages, vi: `tệp có ${pages} trang, dài quá nên không mở`, en: `the file has ${pages} pages, too many to open` },
  from: { mediaPath },
});

const isPdf = (m: MediaIn, head: Buffer): boolean => m.mime === "application/pdf" || head.subarray(0, 5).toString("latin1") === "%PDF-";

let last: Promise<unknown> = Promise.resolve();
/**
 * Pages of every piece of media, in order: a photo gives one page, a PDF one per page (up to the limit). One call after the other, whoever
 * asks: a page is held as a bitmap, and the server has little memory.
 */
export function pagesOf(media: MediaIn[], o: PagesOptions = {}): Promise<PageResult[]> {
  const mine = last.then(() => pagesOfNow(media, o));
  last = mine.catch(() => undefined);
  return mine;
}

async function pagesOfNow(media: MediaIn[], o: PagesOptions): Promise<PageResult[]> {
  const opts = { ...PAGE_DEFAULTS, ...o };
  const out: PageResult[] = [];
  for (const [i, m] of media.entries()) {
    const index = i + 1;
    let bytes: Buffer;
    try {
      // Checked before reading: a file larger than the media store ever keeps is never loaded.
      if ((await stat(m.path)).size > opts.maxBytes) {
        out.push(failure("too-large", index, m.path));
        continue;
      }
      bytes = await readFile(m.path);
    } catch {
      out.push(failure("unreadable", index, m.path));
      continue;
    }
    const dir = o.outDir ?? join(dirname(m.path), "pages");
    const stem = `${basename(m.path, extname(m.path))}-${createHash("sha256").update(m.path).digest("hex").slice(0, 8)}`;
    out.push(...(await pagesOfFile(bytes, m, index, dir, stem, opts, 0)));
  }
  return out;
}

/** The pages of one file, whatever it is: a photo in any format, a PDF, a scan of many pages, an office file, a zip of these. */
async function pagesOfFile(bytes: Buffer, m: MediaIn, index: number, dir: string, stem: string, o: Settled, depth: number): Promise<PageResult[]> {
  if (isPdf(m, bytes)) return pdfPages(bytes, m.path, index, dir, stem, o);
  const kind = photoKind(bytes);
  try {
    if (kind === "tiff") {
      const { pages, total } = await tiffPages(bytes, o.maxPdfPages);
      if (total > o.bookFrom) return [wholeBook(index, m.path, total)];
      const out: PageResult[] = [];
      for (const [i, p] of pages.entries()) {
        const page = await photoPage(Buffer.from(p), m.path, index, dir, `${stem}-p${i + 1}`, o);
        out.push(total > 1 && isPage(page) ? { ...page, from: { mediaPath: m.path, pdfPage: i + 1 } } : page);
      }
      if (total > o.maxPdfPages) out.push(tooLong(index, m.path, total, o.maxPdfPages));
      return out.length > 0 ? out : [failure("unreadable", index, m.path)];
    }
    if (kind !== undefined) return [await photoPage(Buffer.from((await openPhoto(bytes)) ?? bytes), m.path, index, dir, stem, o)];
  } catch {
    return [failure("unreadable", index, m.path)];
  }
  if (m.mime.startsWith("image/")) return [failure("unreadable", index, m.path)];
  let doc;
  try {
    doc = await openDocumentFile(bytes);
  } catch {
    return [failure("unreadable", index, m.path)];
  }
  if (doc.kind === "refused") return [failure(doc.why === "unknown" ? "unsupported" : doc.why, index, m.path)];
  await mkdir(dir, { recursive: true });
  if (doc.kind === "files") {
    // A zip in a zip is not opened: that way a small file can hold any amount.
    if (depth > 0) return [failure("archive", index, m.path)];
    const out: PageResult[] = [];
    let left = o.maxPdfPages;
    let more = 0;
    let book: PageResult | undefined;
    for (const [i, f] of doc.files.entries()) {
      if (left <= 0) {
        more++;
        continue;
      }
      const all = await pagesOfFile(Buffer.from(f.bytes), { path: m.path, mime: "application/octet-stream" }, index, dir, `${stem}-f${i + 1}`, { ...o, maxPdfPages: left }, depth + 1);
      book ??= all.find((r) => !isPage(r) && r.error.code === "book");
      const got = all.filter(isPage);
      left -= got.length;
      out.push(...got);
    }
    if (out.length === 0) return [book ?? failure("empty", index, m.path)];
    return more > 0 ? [...out, tooLong(index, m.path, out.length + more, o.maxPdfPages)] : out;
  }
  const drawn = await drawDocument(doc.blocks, o.maxPdfPages, openPhoto);
  if (drawn.total > o.bookFrom) return [wholeBook(index, m.path, drawn.total)];
  const out: PageResult[] = [];
  for (const [i, p] of drawn.pages.entries()) {
    const path = join(dir, `${stem}-p${i + 1}.png`);
    await writeFile(path, p.png);
    out.push({ path, width: p.width, height: p.height, from: { mediaPath: m.path, pdfPage: i + 1 } });
  }
  if (drawn.total > o.maxPdfPages) out.push(tooLong(index, m.path, drawn.total, o.maxPdfPages));
  return out;
}

async function photoPage(bytes: Buffer, mediaPath: string, index: number, dir: string, stem: string, o: Settled): Promise<PageResult> {
  // Width and height from the header, before anything is decoded: an unknown format is never decoded, and one with more
  // pixels than `maxPixels` (a decompression bomb, or a photo far beyond any phone's) is refused.
  if (photoFormat(bytes) === undefined) return failure(otherPhotoFormat(bytes) ? "unsupported" : "unreadable", index, mediaPath);
  const size = imageSize(bytes);
  if (size === undefined || size.width === 0 || size.height === 0) return failure("unreadable", index, mediaPath);
  if (size.width * size.height > o.maxPixels) return failure("too-large", index, mediaPath);
  const lib = await loadCanvas();
  let img: Image;
  try {
    img = await lib.loadImage(bytes); // Skia applies the EXIF orientation: width and height are as the photo is seen
  } catch {
    return failure("unreadable", index, mediaPath);
  }
  if (img.width === 0 || img.height === 0) return failure("unreadable", index, mediaPath);
  if (Math.max(img.width, img.height) < o.minSide) return failure("too-small", index, mediaPath);
  const scale = Math.min(Math.max(1, o.smallSide / Math.min(img.width, img.height)), o.maxSide / Math.max(img.width, img.height));
  const width = Math.round(img.width * scale);
  const height = Math.round(img.height * scale);
  // The lean of the lines is measured on lines that run across: a page on its side stays as it is.
  const { across, down } = lies(lib, img);
  const angle = down > across ? 0 : skewAngle(lib, img);
  const canvas = lib.createCanvas(width, height);
  const g = canvas.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, width, height);
  g.translate(width / 2, height / 2);
  g.rotate((-angle * Math.PI) / 180);
  g.drawImage(img, -width / 2, -height / 2, width, height);
  const path = join(dir, `${stem}.jpg`);
  await mkdir(dir, { recursive: true });
  await writeFile(path, await canvas.encode("jpeg", 88));
  return { path, width, height, from: { mediaPath } };
}

/**
 * The code of the worker that draws a PDF (plain JavaScript, run from a `data:` URL so the single-file bundle needs no
 * second file). It loads the two libraries from the paths the bot resolved, opens the PDF with eval and font loading
 * off, draws each page up to the limit to a PNG (none of a book) and reports each one; the bot keeps the time and memory limits.
 */
const PDF_WORKER = `
import { parentPort, workerData } from "node:worker_threads";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
const d = workerData;
async function main() {
  const lib = await import(d.canvasUrl);
  const pdfjs = await import(d.pdfUrl);
  const task = pdfjs.getDocument({ data: d.data, ...d.dataUrls, ...d.open, verbosity: pdfjs.VerbosityLevel.ERRORS });
  try {
    let doc;
    try {
      doc = await task.promise;
    } catch {
      parentPort.postMessage({ type: "unreadable" });
      return;
    }
    parentPort.postMessage({ type: "open", numPages: doc.numPages });
    const count = doc.numPages > d.bookFrom ? 0 : Math.min(doc.numPages, d.maxPdfPages);
    for (let n = 1; n <= count; n++) {
      try {
        const page = await doc.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: d.maxSide / Math.max(base.width, base.height) });
        const canvas = lib.createCanvas(Math.round(viewport.width), Math.round(viewport.height));
        const g = canvas.getContext("2d");
        g.fillStyle = "#ffffff";
        g.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, viewport }).promise;
        page.cleanup();
        const path = join(d.dir, d.stem + "-p" + n + ".png");
        await writeFile(path, await canvas.encode("png"));
        parentPort.postMessage({ type: "page", n, path, width: canvas.width, height: canvas.height });
      } catch {
        parentPort.postMessage({ type: "page-error", n });
      }
    }
    parentPort.postMessage({ type: "done" });
  } finally {
    await task.destroy();
  }
}
main().catch(() => parentPort.postMessage({ type: "unreadable" }));
`;

type WorkerNote =
  | { type: "page"; n: number; path: string; width: number; height: number }
  | { type: "page-error"; n: number }
  | { type: "unreadable" }
  | { type: "open"; numPages: number }
  | { type: "done" };

/** What the worker drew, or why the PDF was abandoned. */
type Drawn = { ok: true; pages: WorkerNote[]; numPages: number } | { ok: false; code: "unreadable" | "too-heavy" };

/**
 * What pdfjs opens a PDF with: no eval, no font loading, and native memory bounded too (the worker's resourceLimits cover
 * only the JS heap): no embedded image over `maxPixels`, no canvas over `maxPixels` RGBA pixels.
 */
export function pdfOpenOptions(maxPixels: number): { isEvalSupported: false; disableFontFace: true; maxImageSize: number; canvasMaxAreaInBytes: number } {
  return { isEvalSupported: false, disableFontFace: true, maxImageSize: maxPixels, canvasMaxAreaInBytes: maxPixels * 4 };
}

/** Runs the PDF worker under the time and heap limits; past either it is stopped, and the pages it had drawn by then are kept. */
function drawPdf(bytes: Buffer, dir: string, stem: string, o: Settled): Promise<Drawn> {
  const req = createRequire(import.meta.url);
  const workerData = {
    canvasUrl: pathToFileURL(req.resolve("@napi-rs/canvas")).href,
    pdfUrl: pathToFileURL(req.resolve("pdfjs-dist/legacy/build/pdf.mjs")).href,
    dataUrls: pdfDataUrls(),
    open: pdfOpenOptions(o.maxPixels),
    data: new Uint8Array(bytes),
    maxPdfPages: o.maxPdfPages,
    bookFrom: o.bookFrom,
    maxSide: o.maxSide,
    dir,
    stem,
  };
  return new Promise((resolve) => {
    const notes: WorkerNote[] = [];
    let numPages = 0;
    let settled = false;
    const worker = new Worker(new URL(`data:text/javascript,${encodeURIComponent(PDF_WORKER)}`), {
      workerData,
      resourceLimits: { maxOldGenerationSizeMb: o.pdfMemoryMb, maxYoungGenerationSizeMb: Math.max(16, Math.round(o.pdfMemoryMb / 8)) },
    });
    const end = (d: Drawn): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve(d);
    };
    const tooHeavy = (): void => end(notes.some((n) => n.type === "page") ? { ok: true, pages: notes, numPages } : { ok: false, code: "too-heavy" });
    const timer = setTimeout(tooHeavy, o.pdfTimeoutMs);
    worker.on("message", (m: WorkerNote) => {
      if (m.type === "unreadable") end({ ok: false, code: "unreadable" });
      else if (m.type === "open") numPages = m.numPages;
      else if (m.type === "done") end({ ok: true, pages: notes, numPages });
      else notes.push(m);
    });
    // Out of memory ends the worker with ERR_WORKER_OUT_OF_MEMORY; any other failure is a file that cannot be opened.
    worker.on("error", (err: Error & { code?: string }) => (err.code === "ERR_WORKER_OUT_OF_MEMORY" ? tooHeavy() : end({ ok: false, code: "unreadable" })));
    worker.on("exit", () => end({ ok: false, code: "unreadable" }));
  });
}

async function pdfPages(bytes: Buffer, mediaPath: string, index: number, dir: string, stem: string, o: Settled): Promise<PageResult[]> {
  await mkdir(dir, { recursive: true });
  const drawn = await drawPdf(bytes, dir, stem, o);
  if (!drawn.ok) return [failure(drawn.code, index, mediaPath)];
  if (drawn.numPages > o.bookFrom) return [wholeBook(index, mediaPath, drawn.numPages)];
  const out: PageResult[] = [];
  for (const note of drawn.pages) {
    if (note.type === "page") out.push({ path: note.path, width: note.width, height: note.height, from: { mediaPath, pdfPage: note.n } });
    else if (note.type === "page-error") out.push({ ...failure("unreadable", index, mediaPath), from: { mediaPath, pdfPage: note.n } });
  }
  if (drawn.numPages > drawn.pages.length) out.push(tooLong(index, mediaPath, drawn.numPages, drawn.pages.length));
  return out;
}

/**
 * Width and height of a JPEG, PNG or WebP from its header alone (nothing is decoded); undefined for any other
 * format or a header that does not hold together. EXIF orientation may swap the two, which leaves their product alone.
 */
/** The accepted photo formats (phones send these); anything else (GIF, BMP, TIFF, HEIC, which Skia here cannot decode) is refused. */
export function photoFormat(b: Buffer): "jpeg" | "png" | "webp" | undefined {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b.length >= 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  return undefined;
}

/** A photo format that is recognised but not accepted: GIF, BMP, TIFF, HEIC/HEIF (refused, never decoded). */
function otherPhotoFormat(b: Buffer): boolean {
  const head = b.subarray(0, 4).toString("latin1");
  return head.startsWith("GIF8") || head.startsWith("BM") || head === "II*\0" || head === "MM\0*" || b.subarray(4, 8).toString("latin1") === "ftyp";
}

export function imageSize(b: Buffer): { width: number; height: number } | undefined {
  if (b.length < 26) return undefined;
  if (b[0] === 0xff && b[1] === 0xd8) {
    // JPEG: walk the segments to the first start-of-frame marker (C0–CF but C4 Huffman, C8 reserved, CC arithmetic).
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return undefined;
      const marker = b[i + 1]!;
      if (marker === 0xff) {
        i++;
        continue;
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      if (marker === 0xd9 || marker === 0xda) return undefined; // image data or the end before any frame header
      const len = b.readUInt16BE(i + 2);
      if (len < 2) return undefined;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
    return undefined;
  }
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && b.subarray(12, 16).toString("latin1") === "IHDR") {
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  }
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP" && b.length >= 30) {
    const chunk = b.subarray(12, 16).toString("latin1");
    if (chunk === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    if (chunk === "VP8L") {
      const [b0, b1, b2, b3] = [b[21]!, b[22]!, b[23]!, b[24]!];
      return { width: 1 + (((b1 & 0x3f) << 8) | b0), height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) };
    }
    if (chunk === "VP8X") return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
  }
  return undefined;
}

/**
 * How much of the writing on a picture runs across it, and how much up and down: the lines of text make bands, dark and light by turns, and
 * each small square with writing in it votes as strongly as its bands stand out.
 */
function lies(lib: CanvasLib, img: Image): { across: number; down: number } {
  const all = squaresOf(lib, img);
  const sum = (side: 1 | -1): number => all.reduce((n, lie) => n + Math.max(0, side * lie), 0);
  return { across: sum(1), down: sum(-1) };
}

/** How the lines lie in each small square of a picture with ink in it, the squares half over each other: 1 all across, -1 all up and down. */
function squaresOf(lib: CanvasLib, img: Image): number[] {
  const k = 900 / Math.max(img.width, img.height);
  const [w, h] = [Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k))];
  const px = grey(lib, img, w, h);
  const sum = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) sum[(y + 1) * (w + 1) + x + 1] = px[y * w + x]! + sum[y * (w + 1) + x + 1]! + sum[(y + 1) * (w + 1) + x]! - sum[y * (w + 1) + x]!;
  // Ink is what is darker than its surroundings, so that a shadow or the desk under the page does not count.
  const R = 14;
  const ink = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [x0, y0, x1, y1] = [Math.max(0, x - R), Math.max(0, y - R), Math.min(w, x + R + 1), Math.min(h, y + R + 1)];
      const mean = (sum[y1 * (w + 1) + x1]! - sum[y0 * (w + 1) + x1]! - sum[y1 * (w + 1) + x0]! + sum[y0 * (w + 1) + x0]!) / ((x1 - x0) * (y1 - y0));
      if (px[y * w + x]! < mean - 18) ink[y * w + x] = 1;
    }
  }
  const T = 90;
  const out: number[] = [];
  for (let y = 0; y + T <= h; y += T / 2) {
    for (let x = 0; x + T <= w; x += T / 2) {
      const rows = new Float64Array(T);
      const cols = new Float64Array(T);
      let all = 0;
      for (let j = 0; j < T; j++) for (let i = 0; i < T; i++) if (ink[(y + j) * w + x + i] === 1) [rows[j], cols[i], all] = [rows[j]! + 1, cols[i]! + 1, all + 1];
      if (all < 0.03 * T * T || all > 0.45 * T * T) continue;
      const [r, c] = [bandsIn(rows), bandsIn(cols)];
      if (r + c > 0) out.push((r - c) / (r + c));
    }
  }
  return out;
}

/** How strongly a profile goes up and down in bands as wide as lines of text: single strokes are smoothed away, and so is a slope or the edge of a photo. */
function bandsIn(p: Float64Array): number {
  const mean = (from: number, to: number): number => {
    let sum = 0;
    const [a, b] = [Math.max(0, from), Math.min(p.length - 1, to)];
    for (let i = a; i <= b; i++) sum += p[i]!;
    return sum / (b - a + 1);
  };
  const level = Array.from(p, (_, i) => mean(i - 1, i + 1) - mean(i - 12, i + 12));
  return level.reduce((s, v) => s + v * v, 0) / level.length;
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
