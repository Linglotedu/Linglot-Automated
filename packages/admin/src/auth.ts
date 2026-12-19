import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const COOKIE_NAME = "lgl_admin";
export const CSRF_COOKIE = "lgl_csrf";
/** The sign-in and reset forms' CSRF cookie: a value no signed-in route accepts. */
export const PRE_CSRF_COOKIE = "lgl_csrf_pre";
const TOKEN_RE = /^[0-9a-f]{64}$/;

/** Reads `data/config/admin-token`, creating it (32 random bytes, hex) when it is missing or damaged. */
export function ensureToken(tokenFile: string): string {
  try {
    const existing = readFileSync(tokenFile, "utf8").trim();
    if (TOKEN_RE.test(existing)) return existing;
  } catch {
    // missing: create below
  }
  const token = randomBytes(32).toString("hex");
  mkdirSync(dirname(tokenFile), { recursive: true });
  writeFileSync(tokenFile, `${token}\n`, { mode: 0o600 });
  return token;
}

/** Compares two strings in constant time (the length of the expected value is not a secret). */
export function safeEqual(given: string | undefined, expected: string): boolean {
  if (given === undefined) return false;
  const a = createHmac("sha256", "cmp").update(given).digest();
  const b = createHmac("sha256", "cmp").update(expected).digest();
  return timingSafeEqual(a, b) && given.length === expected.length;
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const piece of (header ?? "").split(";")) {
    const i = piece.indexOf("=");
    if (i < 1) continue;
    out[piece.slice(0, i).trim()] = piece.slice(i + 1).trim();
  }
  return out;
}

export function bearerOf(header: string | undefined): string | undefined {
  const m = /^Bearer\s+(\S+)$/i.exec(header ?? "");
  return m?.[1];
}

/** The CSRF value: bound to the admin token alone, so it survives a restart of the server (cookies and open pages stay valid). */
export function csrfFor(token: string): string {
  return createHmac("sha256", token).update("csrf").digest("hex");
}

/** `Host` must be exactly this machine's loopback address with the server's port. */
export function hostAllowed(host: string | undefined, port: number): boolean {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

/** The answer of `GET /api/whoami?nonce=<hex>`: HMAC-SHA256 keyed with the admin token, hex. */
export function whoamiProof(token: string, nonce: string): string {
  return createHmac("sha256", token).update(nonce).digest("hex");
}
