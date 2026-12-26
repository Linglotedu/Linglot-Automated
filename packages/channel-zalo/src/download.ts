import { type AttachmentRef, type DownloadedMedia, MAX_MEDIA_BYTES, MediaError } from "@linglot/core";
import { defaultLookup, MAX_MEDIA_REDIRECTS, refuseMediaUrl, type LookupAll } from "./media-guard.js";

export type DownloadOptions = {
  /** The HTTP client for downloading photos and files (default: global fetch). */
  fetchImpl?: typeof fetch;
  /** How long one download may take. Default 60 seconds. */
  downloadTimeoutMs?: number;
  /** Resolves a media host to its addresses, to refuse private ones (default: the system resolver). */
  lookupImpl?: LookupAll;
};

const errName = (err: unknown): string => (err instanceof Error ? err.name : typeof err);

/**
 * Downloads a photo, file, video or voice message from the address Zalo gave with it (HTTPS only, at most
 * `MAX_MEDIA_BYTES`, read in pieces so a bigger one is cut off early). Read-only: it signs nothing in and sends nothing.
 * The address comes inside a message, so it is fetched only from a Zalo media host that resolves to public addresses;
 * redirects are followed by hand, each hop checked the same way.
 */
export async function downloadMedia(att: AttachmentRef, maxBytes: number, o: DownloadOptions): Promise<DownloadedMedia> {
  if (att.kind === "link") throw new MediaError("unsupported", "A link is not downloaded");
  if (att.url === undefined) throw new MediaError("no-link", `The ${att.kind} came without an address`);
  let url: URL;
  try {
    url = new URL(att.url);
  } catch (err) {
    throw new MediaError("no-link", `The ${att.kind} address is not valid`, { cause: err });
  }
  // Never fetched in the clear: a plain address is asked for over HTTPS.
  if (url.protocol === "http:" && url.port === "") url.protocol = "https:";
  if (url.protocol !== "https:") throw new MediaError("no-link", `The ${att.kind} address is not HTTPS`);
  if (att.size !== undefined && att.size > maxBytes) throw new MediaError("too-large", `The ${att.kind} is ${att.size} bytes`);
  const resolve = o.lookupImpl ?? defaultLookup;
  const signal = AbortSignal.timeout(o.downloadTimeoutMs ?? (maxBytes > MAX_MEDIA_BYTES ? 15 * 60_000 : 60_000));
  let res: Response;
  for (let hop = 0; ; hop++) {
    const refused = await refuseMediaUrl(url, resolve);
    if (refused !== undefined) throw new MediaError("no-link", `The ${att.kind} address is refused: ${refused}`);
    try {
      res = await (o.fetchImpl ?? fetch)(url, { signal, redirect: "manual", headers: { referer: "https://chat.zalo.me/", accept: "*/*" } });
    } catch (err) {
      throw new MediaError("failed", `Download of the ${att.kind} failed: ${errName(err)}`, { cause: err });
    }
    if (res.status < 300 || res.status >= 400 || res.status === 304) break;
    await res.body?.cancel().catch(() => {});
    const location = res.headers.get("location");
    if (location === null || hop >= MAX_MEDIA_REDIRECTS) throw new MediaError("failed", `Download of the ${att.kind} failed: too many or empty redirects`);
    try {
      url = new URL(location, url);
      if (url.protocol === "http:" && url.port === "") url.protocol = "https:";
    } catch (err) {
      throw new MediaError("failed", `Download of the ${att.kind} failed: a redirect to an invalid address`, { cause: err });
    }
  }
  if (res.status === 404 || res.status === 410) throw new MediaError("not-found", `Zalo no longer has the ${att.kind} (HTTP ${res.status})`);
  if (!res.ok) throw new MediaError("failed", `Download of the ${att.kind} failed: HTTP ${res.status} (${url.hostname.slice(0, 80)})`);
  const declared = Number(res.headers.get("content-length") ?? NaN);
  if (declared > maxBytes) {
    await res.body?.cancel().catch(() => {});
    throw new MediaError("too-large", `The ${att.kind} is ${declared} bytes`);
  }
  const mime = res.headers.get("content-type") ?? "application/octet-stream";
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    const reader = (res.body as ReadableStream<Uint8Array> | null)?.getReader();
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new MediaError("too-large", `The ${att.kind} is over ${maxBytes} bytes`);
        }
        chunks.push(value);
      }
    }
  } catch (err) {
    if (err instanceof MediaError) throw err;
    throw new MediaError("failed", `Download of the ${att.kind} broke off: ${errName(err)}`, { cause: err });
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  return { bytes, mime };
}
