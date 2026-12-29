import { MediaError, type AttachmentRef, type DownloadedMedia, type IncomingEvent } from "../channel/channel.js";
import { makeZip } from "../zip.js";

/** Services whose links lead to one file, and the address its content comes from. What else a link leads to (a folder, an album, a web page) only a person can open. */
const SERVICES: [RegExp, (id: string, url: string) => string][] = [
  [/^https?:\/\/drive\.google\.com\/(?:file\/(?:u\/\d+\/)?d\/|(?:open|uc)\?(?:[^#\s]*&)?id=)([\w-]{20,})/iu, (id) => `https://drive.google.com/uc?export=download&id=${id}`],
  [/^https?:\/\/docs\.google\.com\/document\/(?:u\/\d+\/)?d\/([\w-]{20,})/iu, (id) => `https://docs.google.com/document/d/${id}/export?format=pdf`],
  [/^https?:\/\/docs\.google\.com\/presentation\/(?:u\/\d+\/)?d\/([\w-]{20,})/iu, (id) => `https://docs.google.com/presentation/d/${id}/export/pdf`],
  [/^https?:\/\/(?:www\.)?dropbox\.com\/(s|scl\/fi)\//iu, (_, url) => { const u = new URL(url); u.searchParams.set("dl", "1"); return u.href; }],
  // Its page shows the scan as pictures (`scansOn`).
  [/^https?:\/\/(?:[\w-]+\.)*(camscanner)\.com\/\S/iu, (_, url) => url],
];

/** Where the file behind a link is downloaded from; undefined when the link leads to none he can open. */
export function fileBehind(url: string): string | undefined {
  for (const [at, address] of SERVICES) {
    const m = at.exec(url);
    if (m) return address(m[1] as string, url);
  }
  return undefined;
}

/** The links of a message, from its card and its words, each once: a `file` when he can open what is behind it, like one sent to him, else a `link`. */
export function linksIn(e: Pick<IncomingEvent, "attachments" | "text" | "msgId">): AttachmentRef[] {
  const cards = e.attachments.filter((a) => a.kind === "link");
  const urls = [...cards.map((a) => a.url ?? ""), e.text ?? ""].flatMap((t) => t.match(/https?:\/\/[^\s<>"]+/giu) ?? []).map((u) => u.replace(/[).,;!?]+$/u, ""));
  return [...new Set(urls)].map((url, i) => {
    const name = cards.find((c) => c.url?.startsWith(url))?.name;
    return { kind: fileBehind(url) === undefined ? "link" : "file", refId: `link:${e.msgId}:${i + 1}`, url, ...(name !== undefined ? { name } : {}) };
  });
}

/** It came as a link, whether he can open it or not. */
export const cameByLink = (a: AttachmentRef): boolean => a.kind === "link" || a.refId.startsWith("link:");

/** The scanned pages a CamScanner page shows, in order: their addresses stand in the data it carries, beside those of the small previews (`pixel`). */
export function scansOn(html: string): string[] {
  const plain = html.replace(/\\u002f/giu, "/").replace(/\\u0026|&amp;/giu, "&");
  const pages = new Map<string, string>();
  for (const url of plain.match(/https:\/\/[\w.-]+\.(?:intsig\.net|camscanner\.com)\/[\w/]*resize_jpg\w*\?[^"'\s<>\\]*/giu) ?? []) {
    const q = new URL(url).searchParams;
    const page = q.get("file_name");
    if (page !== null && !q.has("pixel") && !pages.has(page)) pages.set(page, url);
  }
  return [...pages.values()];
}

/** A scan of more pages than this is a book: none of them is fetched. */
const MOST_SCANS = 40;
/** So many of its pages are fetched at once. */
const AT_ONCE = 4;
/** Every page of a scan carries this day, so that the same scan opened twice is the same file. */
const SCANNED = new Date(2000, 0, 1);

/**
 * Downloads a photo or file with the channel's `download`, at most `max` bytes; one that came as a link from the address its content has. A
 * scan that its app shows page by page comes as a zip of its pages. A page that is no scan asks to sign in, or the file is gone: "unsupported".
 */
export async function downloadFile(ref: AttachmentRef, max: number, download: (ref: AttachmentRef, max: number) => Promise<DownloadedMedia>): Promise<DownloadedMedia> {
  const behind = cameByLink(ref) && ref.url !== undefined ? fileBehind(ref.url) : undefined;
  if (behind === undefined) return download(ref, max);
  const got = await download({ ...ref, url: behind }, max);
  if (!/^text\/html\b/iu.test(got.mime)) return got;
  const scans = scansOn(new TextDecoder().decode(got.bytes));
  if (scans.length === 0) throw new MediaError("unsupported", "The link leads to a page, not to a file shared with everybody who has it");
  if (scans.length > MOST_SCANS) throw new MediaError("too-large", `The scan behind the link has ${scans.length} pages`);
  const pages: DownloadedMedia[] = [];
  let left = max;
  for (let i = 0; i < scans.length; i += AT_ONCE) {
    const some = await Promise.all(scans.slice(i, i + AT_ONCE).map((url) => download({ ...ref, url }, left)));
    left -= some.reduce((n, p) => n + p.bytes.byteLength, 0);
    if (left < 0) throw new MediaError("too-large", `The scan behind the link is over ${max} bytes`);
    pages.push(...some);
  }
  return pages.length === 1 ? (pages[0] as DownloadedMedia) : { bytes: makeZip(pages.map((p, i) => ({ name: `${i + 1}.jpg`, data: Buffer.from(p.bytes), mtime: SCANNED }))), mime: "application/zip" };
}
