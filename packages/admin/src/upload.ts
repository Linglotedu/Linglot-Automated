import { randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { isEncryptedBackup } from "@linglot/core";

/** A machine-move file holds the database, settings and (Phase 0) little media: 2 GB is far above it. */
export const MAX_UPLOAD_BYTES = 2 * 1024 ** 3;

export type UploadResult = { ok: true; name: string; bytes: number } | { ok: false; status: number; messageVi: string };

/**
 * Receives a machine-move file sent by the browser as the raw request body (admin.js, `fetch` with the file) into
 * `data/backups`. It is written to a hidden temporary name first, accepted only when it starts with the encrypted
 * backup header (`LGLBK1`), and then renamed to `linglot-move-tai-len-<time>.lglbk`. Everything else (decrypting,
 * checking the archive and the database) is the restore's job, which runs only when a person restores it.
 */
export async function receiveMoveUpload(req: IncomingMessage, o: { dataDir: string; now: Date; maxBytes: number }): Promise<UploadResult> {
  const tooBig: UploadResult = { ok: false, status: 413, messageVi: `Tệp quá lớn (tối đa ${Math.floor(o.maxBytes / 1024 ** 2)} MB).` };
  const declared = Number(req.headers["content-length"] ?? Number.NaN);
  if (Number.isFinite(declared) && declared > o.maxBytes) {
    req.resume();
    return tooBig;
  }
  const dir = join(o.dataDir, "backups");
  await mkdir(dir, { recursive: true });
  const part = join(dir, `.upload-${randomBytes(8).toString("hex")}.part`);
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
        if (bytes > o.maxBytes) {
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
    await closed;
    if (tooLarge) {
      await rm(part, { force: true });
      return tooBig;
    }
    if (bytes === 0 || !(await isEncryptedBackup(part))) {
      await rm(part, { force: true });
      return { ok: false, status: 400, messageVi: "Đây không phải tệp chuyển máy của Linglot (tệp .lglbk). Chọn đúng tệp rồi thử lại." };
    }
    const stamp = o.now.toISOString().replace(/[-:]/g, "").slice(0, 15);
    const name = `linglot-move-tai-len-${stamp}.lglbk`;
    await rename(part, join(dir, name));
    return { ok: true, name, bytes };
  } catch (err) {
    out.destroy();
    await closed;
    await rm(part, { force: true });
    throw err;
  }
}
