/**
 * Any photo as a JPEG. Phones, scanners and Zalo itself give photos in formats little else opens: HEIC (iPhone), JPEG XL (Zalo's quoted
 * photos), AVIF, TIFF (scanners), BMP, GIF. The media store turns each into a JPEG as it comes in (`PackDef.convertMedia`), so
 * everything behind it, the vision models included, sees one format. What a file is comes from its first bytes, never its name.
 *
 * The size is read before anything is decoded and a picture over `MAX_PIXELS` is refused. HEIC and JPEG XL are decoded by WebAssembly
 * (`heic-decode`, `@jsquash/jxl`), TIFF in plain JavaScript (`utif2`), the rest by Skia. Each is loaded when the first such photo comes.
 */
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import type { DownloadedMedia } from "@linglot/core";

type Pixels = { data: Uint8ClampedArray | Uint8Array; width: number; height: number };
const MAX_PIXELS = 60_000_000;

// --- JPEG XL ----------------------------------------------------------------------------------------------------------------------

/** The part of the library used here: its own types are the browser's. */
type Decode = (file: ArrayBuffer) => Promise<Pixels>;
type Library = { init(module: unknown): Promise<unknown>; default: Decode };
const { WebAssembly: wasm } = globalThis as unknown as { WebAssembly: { compile(bytes: Uint8Array): Promise<unknown> } };
let jxl: Promise<Decode> | undefined;

function loadJxl(): Promise<Decode> {
  jxl ??= (async () => {
    const lib = (await import("@jsquash/jxl/decode.js")) as unknown as Library;
    const file = createRequire(import.meta.url).resolve("@jsquash/jxl/codec/dec/jxl_dec.wasm");
    await lib.init(await wasm.compile(await readFile(file)));
    return lib.default;
  })();
  jxl.catch(() => (jxl = undefined));
  return jxl;
}

// --- what a photo is ----------------------------------------------------------------------------------------------------------------

export type PhotoKind = "jpeg" | "png" | "webp" | "gif" | "bmp" | "avif" | "heic" | "jxl" | "tiff";

export function photoKind(b: Uint8Array): PhotoKind | undefined {
  const at = (from: number, to: number): string => String.fromCharCode(...b.subarray(from, to));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (at(0, 4) === "\x89PNG") return "png";
  if (at(0, 4) === "RIFF" && at(8, 12) === "WEBP") return "webp";
  if (at(0, 4) === "GIF8") return "gif";
  if (at(0, 2) === "BM" && b.length > 26 && b[6] === 0 && b[8] === 0) return "bmp";
  if ((b[0] === 0xff && b[1] === 0x0a) || at(0, 8) === "\0\0\0\x0cJXL ") return "jxl";
  if (at(0, 4) === "II*\0" || at(0, 4) === "MM\0*") return "tiff";
  if (at(4, 8) === "ftyp") {
    // The brands the file says it can be read as; "mif1" alone does not say which of the two it is.
    const brands = at(8, Math.min(b.length, 8 + 80));
    if (/avif|avis/u.test(brands)) return "avif";
    if (/hei[cxms]|hev[cxms]|mif1|msf1/u.test(brands)) return "heic";
  }
  return undefined;
}

/** The largest picture an AVIF or HEIC file declares (its `ispe` boxes), before anything is decoded. */
function declaredPixels(b: Uint8Array): number {
  const buf = Buffer.from(b.buffer, b.byteOffset, Math.min(b.byteLength, 1024 * 1024));
  let most = 0;
  for (let i = buf.indexOf("ispe"); i >= 0 && i + 16 <= buf.length; i = buf.indexOf("ispe", i + 4)) most = Math.max(most, buf.readUInt32BE(i + 8) * buf.readUInt32BE(i + 12));
  return most;
}

const checked = (p: Pixels): Pixels => {
  if (!(p.width > 0 && p.height > 0) || p.width * p.height > MAX_PIXELS) throw new Error("the picture is too large");
  return p;
};
async function jpegOf(p: Pixels): Promise<Uint8Array> {
  const { createCanvas, ImageData } = await import("@napi-rs/canvas");
  const layer = createCanvas(p.width, p.height);
  layer.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(p.data), p.width, p.height), 0, 0);
  // On white: a transparent page is paper, not black.
  const c = createCanvas(p.width, p.height);
  const g = c.getContext("2d");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, p.width, p.height);
  g.drawImage(layer, 0, 0);
  return c.encode("jpeg", 92);
}

type Utif = { decode(b: ArrayBuffer): (Record<string, unknown> & { width: number; height: number })[]; decodeImage(b: ArrayBuffer, ifd: unknown): void; toRGBA8(ifd: unknown): Uint8Array };

/** Every page of a scanner's TIFF, at most `limit`, as JPEGs. */
export async function tiffPages(bytes: Uint8Array, limit: number): Promise<{ pages: Uint8Array[]; total: number }> {
  const lib = (await import("utif2")) as unknown as Utif & { default?: Utif };
  const u = lib.default ?? lib;
  const file = new Uint8Array(bytes).buffer;
  const all = u.decode(file);
  const pages: Uint8Array[] = [];
  let total = 0;
  for (const ifd of all) {
    const size = (tag: string): number => Number((ifd[tag] as number[] | undefined)?.[0] ?? 0);
    // A small preview of the page before it is no page.
    if (Number((ifd["t254"] as number[] | undefined)?.[0] ?? 0) & 1) continue;
    checked({ data: new Uint8Array(), width: size("t256"), height: size("t257") });
    if (++total > limit) continue;
    u.decodeImage(file, ifd);
    pages.push(await jpegOf({ data: u.toRGBA8(ifd), width: ifd.width, height: ifd.height }));
  }
  return { pages, total };
}

/** A photo as JPEG, PNG or WebP: the same bytes when it is one, else decoded and written again. Throws when it cannot be read. */
export async function openPhoto(bytes: Uint8Array): Promise<Uint8Array | undefined> {
  const kind = photoKind(bytes);
  switch (kind) {
    case undefined:
      return undefined;
    case "jpeg":
    case "png":
    case "webp":
      return bytes;
    case "jxl":
      // The decoder wants the file's own buffer, not a window on a larger one.
      return jpegOf(checked(await (await loadJxl())(new Uint8Array(bytes).buffer)));
    case "tiff":
      return (await tiffPages(bytes, 1)).pages[0];
    case "heic": {
      if (declaredPixels(bytes) > MAX_PIXELS) throw new Error("the picture is too large");
      const decode = createRequire(import.meta.url)("heic-decode") as (i: { buffer: Uint8Array }) => Promise<Pixels>;
      return jpegOf(checked(await decode({ buffer: new Uint8Array(bytes) })));
    }
    default: {
      const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const pixels = kind === "gif" ? b.readUInt16LE(6) * b.readUInt16LE(8) : kind === "bmp" ? Math.abs(b.readInt32LE(18) * b.readInt32LE(22)) : declaredPixels(bytes);
      if (pixels > MAX_PIXELS) throw new Error("the picture is too large");
      const { createCanvas, loadImage } = await import("@napi-rs/canvas");
      const img = await loadImage(b);
      const c = createCanvas(img.width, img.height);
      c.getContext("2d").drawImage(img, 0, 0);
      return jpegOf({ data: c.getContext("2d").getImageData(0, 0, img.width, img.height).data, width: img.width, height: img.height });
    }
  }
}

/** For the media store: the photo in a form everything opens; undefined when it needs no change or is no single photo. */
export async function openable(file: DownloadedMedia): Promise<DownloadedMedia | undefined> {
  const kind = photoKind(file.bytes);
  if (kind === undefined || kind === "jpeg" || kind === "png" || kind === "webp") return undefined;
  if (kind === "tiff") {
    // A scan of several pages stays whole: its pages are drawn one by one (`pagesOf`).
    const { pages, total } = await tiffPages(file.bytes, 1);
    return total === 1 && pages[0] ? { bytes: pages[0], mime: "image/jpeg" } : undefined;
  }
  const bytes = await openPhoto(file.bytes);
  return bytes ? { bytes, mime: "image/jpeg" } : undefined;
}

/** A white 600 × 500 picture with a black square in its top left corner. */
export const SAMPLE_JXL = "/wqYL7ATAWAEJdwAGkxAA0zABDQA+TwAAFRoSBJQMAAAgE2HiJFmoIphS6tScCjOqC7GeI0xXowRADE3jlaiSHwK3ZTaEuPBBJl4iOF95GOG8R7XiPz/Gc0f+cUN7GV+g308BZHLy+f4egZVH/ORiPzUfZv5uRee6BeQ/f0P1r431Hf/MkmnSzLpaxzpKc/ok89hK9H6Fvv5v5v/kS/f3+o/OfkHAR5Mz/xDoQLbhjeg4zJ7bzN1EgCIQgkiCkYK1LsbN26MS8+IldTSUaYY7oA1jTEYilWMMSLGqBhjGKUYg6WQE4OTMcYwhjGGjNbJXsoAwB/16///////////////////oPf/////////////////DP////////9/0MmNbLSrCsxXanL2gg+nHw1keh1AaA6f+5wLRMt2ZC6hjvmTWEAsNAoN6FuaghwO2nZ0PohSkrLf8OEyAqBykEDii3eHMFP/ySPhA8bp9wuGQTsJoLb4wqr6eQXQwgJYBe1S1YtCgYNflaXIUlVBZmJVVUYuWFWV6GdWVc20hVVVPbyAquo7fVXn91VVFd5VRVVRUVVFxUCdUJUT4/Aqq6uQAgExEJBC56C7cVTpjwq15ms2B60zPZgXoGiR/Xv4YwAt+CDW697ghYBhKR6gDqSgwI0xBmcypisAQYcTAMCP1VlnZiCj8J1MXlT/rI4zHwMhtu/9quLyd3VaORgosnSnVhT1H6ozy8NAhcW7zInI/F8dZkYGviXVNc1F16fq8NoecBPdbnkavoIbPtS624jBBpQ8jZlSCCowX6nJ2Qs+nH6oeiEA05gphaAC85WanL3gw+kH+DAzAKMzRACw4MPpB+hDTgDDUPsHoALzlZqcveDD6QfoQ04Aw1D7B6AC85WanL3gw+kH2JNBAFOoGQCw4MPpBw==";

/** Self-test: the decoders are there and open a picture (release bundle and Docker image). */
export async function photosSelfTest(): Promise<void> {
  const got = await openable({ bytes: Buffer.from(SAMPLE_JXL, "base64"), mime: "image/jxl" });
  if (got === undefined || got.bytes[0] !== 0xff) throw new Error("the JPEG XL decoder gave no picture");
  if (typeof createRequire(import.meta.url)("heic-decode") !== "function") throw new Error("the HEIC decoder does not load");
  if (typeof createRequire(import.meta.url)("word-extractor") !== "function") throw new Error("the reader of old Word files does not load");
}
