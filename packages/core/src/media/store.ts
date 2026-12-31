import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { MAX_MEDIA_BYTES, MediaError, type AttachmentRef, type DownloadedMedia, type LocalFile } from "../channel/channel.js";
import type { Clock } from "../time/clock.js";

/** What a feature gets: a photo or file of a message, on disk. Rejects only with `MediaError`. */
export type MediaPort = { get(ref: AttachmentRef): Promise<LocalFile> };

/** The largest photo or file he opens (40 MB): a scan of ten photos straight from a phone fits, a book of scans does not. */
export const MAX_FILE_BYTES = 40 * 1024 * 1024;

/** How long a downloaded photo or file stays in `data/media`. */
export const MEDIA_KEEP_DAYS = 30;
/** The folder of `data/media` whose files are kept for good (pages of the centre's books and of marked work). */
export const KEPT_MEDIA = "kept";
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

const EXT: Record<string, string> = {
  "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif", "image/heic": ".heic",
  "application/pdf": ".pdf", "video/mp4": ".mp4", "audio/mpeg": ".mp3", "audio/aac": ".aac", "audio/mp4": ".m4a",
  "application/msword": ".doc", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/vnd.ms-excel": ".xls", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "text/plain": ".txt", "text/csv": ".csv", "application/zip": ".zip", "application/x-zip-compressed": ".zip",
  "application/vnd.ms-powerpoint": ".ppt", "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
  "audio/x-m4a": ".m4a", "audio/m4a": ".m4a",
};

type Meta = { file: string; sha256: string; mime: string; bytes: number; at: string };

/** Labels Zalo's servers use that are not the standard ones. */
const ALIASES: Record<string, string> = { "image/jpg": "image/jpeg", "image/pjpeg": "image/jpeg", "image/x-png": "image/png", "application/x-pdf": "application/pdf" };
const cleanMime = (m: string): string => {
  const plain = m.split(";")[0]!.trim().toLowerCase() || "application/octet-stream";
  return ALIASES[plain] ?? plain;
};

/** What the file is, by its first bytes: the server's label is only believed when they say nothing (Zalo says "image/jpg", or nothing useful). */
function mimeOf(bytes: Uint8Array, label: string): string {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, 16));
  const text = b.toString("latin1");
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (text.startsWith("\x89PNG")) return "image/png";
  if (text.startsWith("GIF8")) return "image/gif";
  if (text.startsWith("RIFF") && text.slice(8, 12) === "WEBP") return "image/webp";
  if (text.startsWith("%PDF-")) return "application/pdf";
  // JPEG XL, bare or in its container.
  if ((b[0] === 0xff && b[1] === 0x0a) || text.startsWith("\0\0\0\x0cJXL ")) return "image/jxl";
  return cleanMime(label);
}
const hex = (b: Uint8Array | string): string => createHash("sha256").update(b).digest("hex");

/**
 * Photos and files of messages, downloaded once and kept under `dir` (the machine's `data/media`) for
 * `MEDIA_KEEP_DAYS` days. A file is stored under its SHA-256 (the same photo sent twice is one file); a small
 * `<key>.json` beside it remembers which attachment it was, so a second `get` of the same attachment reads the disk.
 * Every failure, the channel's or the disk's, ends as a `MediaError`.
 */
export class MediaStore implements MediaPort {
  private readonly inFlight = new Map<string, Promise<LocalFile>>();
  private lastSweep = -Infinity;

  constructor(
    private readonly deps: {
      dir: string;
      download: (ref: AttachmentRef, maxBytes: number) => Promise<DownloadedMedia>;
      clock: Pick<Clock, "now">;
      /** Turns a file nothing here can open into one that can be (a JPEG XL photo); undefined when it needs no change. */
      convert?: ((file: DownloadedMedia) => Promise<DownloadedMedia | undefined>) | undefined;
    },
  ) {}

  get(ref: AttachmentRef): Promise<LocalFile> {
    const key = hex(`${ref.kind}:${ref.refId}:${ref.name ?? ""}`).slice(0, 32);
    const running = this.inFlight.get(key);
    if (running) return running;
    const p = this.fetch(ref, key).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, p);
    return p;
  }

  /**
   * Forgets every attachment stored more than `MEDIA_KEEP_DAYS` days ago (by the bot's clock) and deletes the files no
   * remaining attachment uses, plus temp files a stop left behind. Returns how many files went.
   */
  async sweep(): Promise<number> {
    const { dir } = this.deps;
    if (!existsSync(dir)) return 0;
    const cutoff = this.deps.clock.now().getTime() - MEDIA_KEEP_DAYS * DAY_MS;
    const names = await readdir(dir);
    const keep = new Set<string>();
    const gone: string[] = [];
    for (const name of names.filter((n) => n.endsWith(".json"))) {
      const meta = await this.readMeta(join(dir, name));
      if (meta && Date.parse(meta.at) >= cutoff) keep.add(meta.file);
      else gone.push(name);
    }
    // A file with no note may be one a download is writing right now (its note comes next): only files that have sat
    // unused for an hour (disk time against the bot's clock, as the backup's staging sweep does) go.
    const settled = this.deps.clock.now().getTime() - HOUR_MS;
    for (const name of names) {
      if (name.endsWith(".json") || keep.has(name)) continue;
      const s = await stat(join(dir, name)).catch(() => undefined);
      if (s?.isFile() && s.mtimeMs < settled) gone.push(name);
    }
    let removed = 0;
    for (const name of gone) {
      try {
        await rm(join(dir, name), { force: true });
        removed++;
      } catch {
        // busy: the next sweep tries again
      }
    }
    return removed;
  }

  private async fetch(ref: AttachmentRef, key: string): Promise<LocalFile> {
    await this.sweepDaily();
    const { dir } = this.deps;
    const metaPath = join(dir, `${key}.json`);
    try {
      const cached = await this.cached(metaPath);
      if (cached) return cached;
      if (ref.size !== undefined && ref.size > MAX_FILE_BYTES) throw new MediaError("too-large", `The ${ref.kind} is ${ref.size} bytes`);
      let got = await this.download(ref);
      if (got.bytes.byteLength > MAX_FILE_BYTES) throw new MediaError("too-large", `The ${ref.kind} is ${got.bytes.byteLength} bytes`);
      // One that cannot be converted is kept as it came: whoever opens it says what is wrong with it.
      got = (await this.deps.convert?.({ bytes: got.bytes, mime: mimeOf(got.bytes, got.mime) }).catch(() => undefined)) ?? got;
      const mime = mimeOf(got.bytes, got.mime);
      const sha256 = hex(got.bytes);
      const file = `${sha256}${EXT[mime] ?? ".bin"}`;
      await mkdir(dir, { recursive: true });
      const path = join(dir, file);
      // Written beside the target and renamed: a stop half-way leaves a temp file, never a cut-off photo.
      // Named after its content: where the same picture comes twice at one moment, the one that is there already will do.
      if (!existsSync(path)) await this.writeAtomic(path, got.bytes).catch((err: unknown) => { if (!existsSync(path)) throw err; });
      const meta: Meta = { file, sha256, mime, bytes: got.bytes.byteLength, at: this.deps.clock.now().toISOString() };
      await this.writeAtomic(metaPath, JSON.stringify(meta));
      return { path, sha256, mime, bytes: meta.bytes };
    } catch (err) {
      if (err instanceof MediaError) throw err;
      throw new MediaError("failed", `Could not get the ${ref.kind}: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
    }
  }

  /** A hiccup of the network is tried again at once, twice; an answer that says no is not. A big one is asked for once more, with the time a big one takes. */
  private async download(ref: AttachmentRef): Promise<DownloadedMedia> {
    let max = MAX_MEDIA_BYTES;
    for (let left = 2; ; ) {
      try {
        return await this.deps.download(ref, max);
      } catch (err) {
        if (!(err instanceof MediaError)) throw err;
        if (err.reason === "too-large" && max < MAX_FILE_BYTES) max = MAX_FILE_BYTES;
        else if (err.reason !== "failed" || left-- === 0) throw err;
      }
    }
  }

  private async cached(metaPath: string): Promise<LocalFile | undefined> {
    const meta = await this.readMeta(metaPath);
    // One kept before it could be converted is fetched again.
    if (!meta || (this.deps.convert !== undefined && meta.mime === "image/jxl")) return undefined;
    const path = join(this.deps.dir, meta.file);
    return existsSync(path) ? { path, sha256: meta.sha256, mime: cleanMime(meta.mime), bytes: meta.bytes } : undefined;
  }

  /** The note of one attachment; undefined when it is missing or unreadable (then it is downloaded again). */
  private async readMeta(path: string): Promise<Meta | undefined> {
    if (!existsSync(path)) return undefined;
    try {
      const m = JSON.parse(await readFile(path, "utf8")) as Partial<Meta>;
      return typeof m.file === "string" && typeof m.sha256 === "string" && typeof m.mime === "string" && typeof m.at === "string"
        ? { file: m.file, sha256: m.sha256, mime: m.mime, bytes: m.bytes ?? 0, at: m.at }
        : undefined;
    } catch {
      return undefined;
    }
  }

  private async writeAtomic(path: string, data: Uint8Array | string): Promise<void> {
    const tmp = `${path}.${randomUUID()}.tmp`;
    await writeFile(tmp, data);
    await rename(tmp, path);
  }

  private async sweepDaily(): Promise<void> {
    const now = this.deps.clock.now().getTime();
    if (now - this.lastSweep < DAY_MS) return;
    this.lastSweep = now;
    await this.sweep().catch(() => 0);
  }
}
