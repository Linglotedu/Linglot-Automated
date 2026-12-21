import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/** At most this many redirects are followed, each one checked again. */
export const MAX_MEDIA_REDIRECTS = 5;

export type LookupAll = (host: string) => Promise<{ address: string; family: number }[]>;

export const defaultLookup: LookupAll = (host) => lookup(host, { all: true, verbatim: true });

/** Loopback, private, link-local, carrier-grade NAT, multicast, unspecified or reserved: never a public CDN. */
export function isPrivateAddress(address: string): boolean {
  const v = isIP(address);
  if (v === 4) return privateV4(address);
  if (v === 6) {
    const a = address.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/u.exec(a);
    if (mapped) return privateV4(mapped[1] as string);
    if (a === "::" || a === "::1") return true;
    const first = parseInt(a.split(":")[0] || "0", 16);
    // fc00::/7 unique local, fe80::/10 link-local, ff00::/8 multicast.
    return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00;
  }
  return true; // not an address at all: refuse
}

function privateV4(address: string): boolean {
  const [a, b] = address.split(".").map(Number) as [number, number, number, number];
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

/**
 * Why this address may not be fetched, or undefined when it may: HTTPS, and a name that resolves only to public addresses. There is
 * no list of Zalo's servers: it has many names for them (zdn.vn, zadn.vn, dlfl.vn, flchat.vn…) and adds new ones, and a file on one
 * the list lacked could not be opened. What matters is that an address in a message never reaches this computer or its network.
 */
export async function refuseMediaUrl(url: URL, resolve: LookupAll): Promise<string | undefined> {
  if (url.protocol !== "https:") return "not HTTPS";
  if (url.username !== "" || url.password !== "") return "carries credentials";
  const host = url.hostname.replace(/^\[|\]$/gu, "");
  if (isIP(host) !== 0) return "a bare IP address";
  let addresses: { address: string }[];
  try {
    addresses = await resolve(host);
  } catch {
    return `the host name does not resolve (${host.slice(0, 80)})`;
  }
  if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address))) return "the host resolves to a private address";
  return undefined;
}
