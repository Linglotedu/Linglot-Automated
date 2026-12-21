import { pagesOf } from "../media/pages.js";

/** How many pages of a PDF Vinh looks at when somebody asks about it in a chat: enough for a test paper, cheap enough to do at once. */
const CHAT_PAGES = 8;

/** The first pages of a PDF as pictures, for a conversation (`PackDef.conversation.pages`). An unreadable file gives none. */
export async function chatPages(file: { path: string; mime: string }): Promise<{ images: string[]; pages: number }> {
  const drawn = await pagesOf([{ path: file.path, mime: "application/pdf" }], { maxPdfPages: CHAT_PAGES, maxSide: 1600, pdfTimeoutMs: 30_000 });
  const images = drawn.flatMap((p) => ("path" in p ? [p.path] : []));
  const total = drawn.flatMap((p) => ("error" in p && p.error.pages !== undefined ? [p.error.pages] : []))[0];
  return { images, pages: total ?? images.length };
}
