import { randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm, stat, statfs } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { isEncryptedBackup } from "@linglot/core";
import type { T } from "./i18n.js";
import { UPLOAD } from "./strings.js";

/** A machine-move file holds the database, settings and (Phase 0) little media: 2 GB is far above it. */
export const MAX_UPLOAD_BYTES = 2 * 1024 ** 3;

/** Uploaded move files kept in `data/backups` (older ones are removed). */
const KEEP_UPLOADS = 2;
const UPLOAD_RE = /^linglot-move-tai-len-.*\.lglbk$/;
const GB = 1024 ** 3;

/** Free bytes on the disk that holds `dir`. */
const diskFreeBytes = async (dir: string): Promise<number> => {
  const s = await statfs(dir);
  return Number(s.bavail) * Number(s.bsize);
};

type UploadResult = { ok: true; name: string; bytes: number } | { ok: false; status: number; message: T };

/**
 * Receives a machine-move file sent by the browser as the raw request body (admin.js, `fetch` with the file) into
 * `data/backups`. It is written to a hidden temporary name first, accepted only when it starts with the encrypted
 * backup header (`LGLBK1`), and then renamed to `linglot-move-tai-len-<time>.lglbk`. Everything else (decrypting,
 * checking the archive and the database) is the restore's job, which runs only when a person restores it.
 */
export async function receiveMoveUpload(req: IncomingMessage, o: { dataDir: string; now: Date; maxBytes: number; freeBytes?: (dir: string) => Promise<number> }): Promise<UploadResult> {
  const tooBig: UploadResult = { ok: false, status: 413, message: UPLOAD.tooBig(Math.floor(o.maxBytes / 1024 ** 2)) };
  const declared = Number(req.headers["content-length"] ?? Number.NaN);
  if (Number.isFinite(declared) && declared > o.maxBytes) {
    req.resume();
    return tooBig;
  }
  const dir = join(o.dataDir, "backups");
  await mkdir(dir, { recursive: true });
  // The file, and the restore that unpacks it beside the live data, need room: twice its size plus 1 GB.
  const free = o.freeBytes ?? diskFreeBytes;
  const needs = (size: number): number => 2 * size + GB;
  const noRoom = (size: number): UploadResult => ({ ok: false, status: 507, message: UPLOAD.noRoom(Math.ceil(needs(size) / GB)) });
  if (Number.isFinite(declared) && (await free(dir)) < needs(declared)) {
    req.resume();
    return noRoom(declared);
  }
  const part = join(dir, `.upload-${randomBytes(8).toString("hex")}.part`);
  try {
    const { bytes, tooLarge } = await writeBody(req, part, o.maxBytes);
    if (tooLarge) {
      await rm(part, { force: true });
      return tooBig;
    }
    if (bytes === 0 || !(await isEncryptedBackup(part))) {
      await rm(part, { force: true });
      return { ok: false, status: 400, message: UPLOAD.notMoveFile };
    }
    if (!Number.isFinite(declared) && (await free(dir)) + bytes < needs(bytes)) {
      await rm(part, { force: true });
      return noRoom(bytes);
    }
    const stamp = o.now.toISOString().replace(/[-:]/g, "").slice(0, 15);
    const name = `linglot-move-tai-len-${stamp}-${randomBytes(3).toString("hex")}.lglbk`;
    await rename(part, join(dir, name));
    // Keep the newest few: each one holds all the data of a machine.
    const uploads = await Promise.all((await readdir(dir)).filter((n) => UPLOAD_RE.test(n) && n !== name).map(async (n) => ({ n, at: (await stat(join(dir, n))).mtimeMs })));
    uploads.sort((a, b) => b.at - a.at || (a.n < b.n ? 1 : -1)); // newest first, by when it arrived
    for (const old of uploads.slice(KEEP_UPLOADS - 1)) await rm(join(dir, old.n), { force: true });
    return { ok: true, name, bytes };
  } catch (err) {
    await rm(part, { force: true });
    throw err;
  }
}

/** Writes the request's body to the new file `part`; one over `maxBytes` is cut there and said to be too large. */
export async function writeBody(req: IncomingMessage, part: string, maxBytes: number): Promise<{ bytes: number; tooLarge: boolean }> {
  let bytes = 0;
  let tooLarge = false;
  const out = createWriteStream(part, { flags: "wx" });
  // On Windows a file still open cannot be removed: wait until the stream has let go of it.
  const closed = new Promise<void>((r) => out.once("close", () => r()));
  try {
    // Read by hand rather than with pipeline(): a file that turns out too large is drained, not cut off, so the
    // browser still gets the 413 answer.
    await new Promise<void>((resolve, reject) => {
      out.on("error", (e) => {
        if (!tooLarge) reject(e);
      });
      req.on("error", reject);
      req.on("data", (chunk: Buffer) => {
        if (tooLarge) return;
        bytes += chunk.length;
        if (bytes > maxBytes) {
          tooLarge = true;
          out.destroy();
          return;
        }
        if (!out.write(chunk)) {
          req.pause();
          out.once("drain", () => req.resume());
        }
      });
      req.on("end", () => (tooLarge ? resolve() : out.end(() => resolve())));
    });
  } finally {
    out.destroy();
    await closed;
  }
  return { bytes, tooLarge };
}
