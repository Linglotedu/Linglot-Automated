import { readdir, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pagesOf } from "../media/pages.js";

/** How many pages of a file Vinh looks at when somebody asks about it in a chat: enough for a test paper, cheap enough to do at once. */
const CHAT_PAGES = 8;
/** The drawn pages are only needed for the answer; the next file clears what is older than this. */
const KEEP_MS = 24 * 3_600_000;

/** Deletes the pictures of a folder that are older than a day. */
export async function clearOld(dir: string, now: Date): Promise<void> {
  for (const name of await readdir(dir).catch(() => [])) {
    const path = join(dir, name);
    const s = await stat(path).catch(() => undefined);
    if (s?.isFile() && now.getTime() - s.mtimeMs > KEEP_MS) await rm(path, { force: true }).catch(() => undefined);
  }
}

/** The first pages of a file as pictures, for a conversation (`PackDef.conversation.pages`). One that cannot be opened gives none, and why; a book only its number of pages. */
export async function chatPages(file: { path: string; mime: string }, now: Date): Promise<{ images: string[]; pages: number; problem?: string; book?: boolean }> {
  const outDir = join(dirname(file.path), "chat-pages");
  await clearOld(outDir, now);
  const drawn = await pagesOf([{ path: file.path, mime: file.mime }], { outDir, maxPdfPages: CHAT_PAGES, maxSide: 1600, pdfTimeoutMs: 30_000 });
  const images = drawn.flatMap((p) => ("path" in p ? [p.path] : []));
  const errors = drawn.flatMap((p) => ("error" in p ? [p.error] : []));
  const pages = errors.find((e) => e.pages !== undefined)?.pages ?? images.length;
  if (errors.some((e) => e.code === "book")) return { images: [], pages, book: true };
  const problem = images.length > 0 ? undefined : errors[0]?.vi;
  return { images, pages, ...(problem !== undefined ? { problem } : {}) };
}
