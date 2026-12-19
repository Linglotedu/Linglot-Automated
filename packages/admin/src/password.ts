import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { ADMIN_PASSWORD_FILE as PASSWORD_FILE, ADMIN_RESET_CODE_FILE as RESET_CODE_FILE } from "@linglot/core";

/**
 * The dashboard password and its one-time reset code, both in the config folder next to the admin token, both hashed
 * with scrypt and written with mode 0600. Neither is ever packed into a backup (see core backup EXCLUDED_CONFIG).
 */
export { ADMIN_PASSWORD_FILE as PASSWORD_FILE, ADMIN_RESET_CODE_FILE as RESET_CODE_FILE } from "@linglot/core";
export const SESSION_COOKIE = "lgl_session";
export const MIN_PASSWORD = 8;
export const MAX_PASSWORD = 200;
/** A session lasts 30 days; changing the password ends every session at once. */
export const SESSION_MS = 30 * 24 * 3600_000;
/** A reset code printed on the machine is good for 15 minutes, once. */
export const RESET_CODE_MS = 15 * 60_000;

const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } as const;
type Hashed = { v: 1; salt: string; hash: string; N: number; r: number; p: number; setAt: string };

const hashWith = (secret: string, salt: Buffer, N: number, r: number, p: number): Buffer =>
  scryptSync(secret.normalize("NFC"), salt, 32, { N, r, p, maxmem: SCRYPT.maxmem });

function makeHash(secret: string, now: Date): Hashed {
  const salt = randomBytes(16);
  return { v: 1, salt: salt.toString("base64"), hash: hashWith(secret, salt, SCRYPT.N, SCRYPT.r, SCRYPT.p).toString("base64"), N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, setAt: now.toISOString() };
}

function matches(h: Hashed, secret: string): boolean {
  const want = Buffer.from(h.hash, "base64");
  const got = hashWith(secret, Buffer.from(h.salt, "base64"), h.N, h.r, h.p);
  return want.length === got.length && timingSafeEqual(want, got);
}

function readJson<X>(file: string): X | undefined {
  try {
    const v = JSON.parse(readFileSync(file, "utf8")) as X;
    return typeof v === "object" && v !== null ? v : undefined;
  } catch {
    return undefined;
  }
}

function writePrivate(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}

const isHashed = (h: Partial<Hashed> | undefined): h is Hashed =>
  h !== undefined && h.v === 1 && typeof h.salt === "string" && typeof h.hash === "string" && Number.isInteger(h.N) && Number.isInteger(h.r) && Number.isInteger(h.p);

/** Why a new password is refused, or undefined when it is fine. */
export function passwordProblem(pw: string, again: string): "short" | "long" | "mismatch" | undefined {
  if (pw.length < MIN_PASSWORD) return "short";
  if (pw.length > MAX_PASSWORD) return "long";
  if (pw !== again) return "mismatch";
  return undefined;
}

/** The stored password of one config folder (`data/config`). */
export class PasswordStore {
  constructor(private readonly configDir: string) {}

  private get file(): string {
    return join(this.configDir, PASSWORD_FILE);
  }

  private record(): Hashed | undefined {
    const h = readJson<Partial<Hashed>>(this.file);
    return isHashed(h) ? h : undefined;
  }

  isSet(): boolean {
    return this.record() !== undefined;
  }

  set(pw: string, now: Date): void {
    writePrivate(this.file, makeHash(pw, now));
  }

  verify(pw: string): boolean {
    const h = this.record();
    return h !== undefined && pw.length <= MAX_PASSWORD && matches(h, pw);
  }

  /** Changes whenever the password does: part of the session key, so a new password ends every old session. */
  fingerprint(): string | undefined {
    return this.record()?.hash;
  }

  /**
   * Writes a one-time reset code and returns it for the console to print: 10 base32 characters (50 random bits),
   * shown `XXXXX-XXXXX`. Only its SHA-256 is stored, so a check is cheap (no scrypt); the code works once, for 15
   * minutes, and is destroyed after 5 wrong attempts in total from anyone (then it must be printed again).
   */
  createResetCode(now: Date): string {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    const code = [...randomBytes(10)].map((b) => alphabet[b & 31]).join("");
    writePrivate(join(this.configDir, RESET_CODE_FILE), { sha256: sha256(code), expiresAt: new Date(now.getTime() + RESET_CODE_MS).toISOString(), wrong: 0 });
    return `${code.slice(0, 5)}-${code.slice(5)}`;
  }

  /**
   * `ok` once for the stored, unexpired code (then it is gone); `wrong` for anything else while a code is stored (the
   * fifth wrong attempt destroys it); `none` when no live code is stored.
   */
  useResetCode(given: string, now: Date): "ok" | "wrong" | "none" {
    const file = join(this.configDir, RESET_CODE_FILE);
    const r = readJson<{ sha256?: unknown; expiresAt?: unknown; wrong?: unknown }>(file);
    if (typeof r?.sha256 !== "string" || typeof r.expiresAt !== "string") return "none";
    if (new Date(r.expiresAt).getTime() <= now.getTime()) {
      rmSync(file, { force: true });
      return "none";
    }
    const want = Buffer.from(r.sha256, "hex");
    const got = Buffer.from(sha256(given.toUpperCase().replace(/[^A-Z0-9]/g, "")), "hex");
    if (want.length === got.length && timingSafeEqual(want, got)) {
      rmSync(file, { force: true });
      return "ok";
    }
    const wrong = (typeof r.wrong === "number" ? r.wrong : 0) + 1;
    if (wrong >= RESET_CODE_TRIES) rmSync(file, { force: true });
    else writePrivate(file, { ...r, wrong });
    return "wrong";
  }
}

/** Wrong attempts a printed code survives in total; the next one destroys it. */
export const RESET_CODE_TRIES = 5;
const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");

/** A signed session value: `<expiry ms>.<nonce>.<hmac>`; the key is bound to the admin token and the password hash. */
export function sessionKey(token: string, fingerprint: string): Buffer {
  return createHmac("sha256", token).update(`session|${fingerprint}`).digest();
}

export function makeSession(key: Buffer, now: Date): string {
  const body = `${now.getTime() + SESSION_MS}.${randomBytes(16).toString("hex")}`;
  return `${body}.${createHmac("sha256", key).update(body).digest("hex")}`;
}

export function sessionValid(key: Buffer, value: string | undefined, now: Date): boolean {
  const m = /^(\d{1,16})\.([0-9a-f]{32})\.([0-9a-f]{64})$/.exec(value ?? "");
  if (!m) return false;
  const want = createHmac("sha256", key).update(`${m[1]}.${m[2]}`).digest();
  const got = Buffer.from(m[3] ?? "", "hex");
  return got.length === want.length && timingSafeEqual(got, want) && Number(m[1]) > now.getTime();
}

/**
 * The key a failure is counted under: an IPv4 address as it is (also when written as `::ffff:a.b.c.d`), an IPv6
 * address by its /64 network, since one machine usually holds a whole /64 and could rotate through it.
 */
export function addressKey(address: string): string {
  const a = address.toLowerCase().replace(/%.*$/, "");
  const v4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/.exec(a);
  if (v4) return v4[1] ?? a;
  if (!a.includes(":")) return a;
  const [head = "", tail = ""] = a.split("::");
  const left = head === "" ? [] : head.split(":");
  const right = a.includes("::") ? (tail === "" ? [] : tail.split(":")) : [];
  const full = a.includes("::") ? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return `${full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/** A shared token bucket: `burst` attempts at once, refilled at `perMinute`. Empty means everyone waits a moment. */
export class TokenBucket {
  private tokens: number;
  private at: number | undefined;
  constructor(private readonly perMinute: number, private readonly burst: number) {
    this.tokens = burst;
  }

  /** Takes one attempt; false when the bucket is empty. */
  take(now: Date): boolean {
    const t = now.getTime();
    if (this.at !== undefined) this.tokens = Math.min(this.burst, this.tokens + ((t - this.at) * this.perMinute) / 60_000);
    this.at = t;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

/** The key all new addresses share once the table is full: they are throttled together, never refused outright. */
export const OVERFLOW_KEY = "overflow";

/**
 * The limits on sign-in attempts. This is the chosen trade-off, kept as it is on purpose:
 *
 * 1. Every attempt first takes a token from one bucket shared by all addresses (passwords: 30 a minute, a burst of
 *    10). When it is empty the attempt is refused with "try again shortly". During a flood of password guesses the
 *    owner may therefore be unable to sign in with the password, and uses the one-time code instead.
 * 2. Then each address has its own exponential backoff (IPv6 grouped by /64): after 5 failures it waits 15 minutes,
 *    and each further failure doubles the wait, at most a day; a success, or a day without failures, forgets it. A
 *    blocked entry is never dropped. When the table is full, new addresses share one overflow entry with its own
 *    backoff, so they are throttled as a group and never refused outright.
 * 3. The one-time reset code has its own `LoginLimit` (its own small bucket and table), never touched by password
 *    attempts. The code is printed only on the machine (`bot.mjs admin reset-password`), works once, for 15 minutes.
 * 4. An empty bucket raises one alert an hour (the server does that), so a flood is visible.
 *
 * The address is the socket's own, or the client a trusted proxy names. Kept in memory: a restart forgets it.
 */
export class LoginLimit {
  private readonly fails = new Map<string, { n: number; last: number }>();
  private readonly bucket: TokenBucket;
  constructor(private readonly o: { perMinute?: number; burst?: number; free?: number; baseMs?: number; maxMs?: number; maxEntries?: number } = {}) {
    this.bucket = new TokenBucket(o.perMinute ?? 30, o.burst ?? 10);
  }

  private get free(): number { return this.o.free ?? 5; }
  private get baseMs(): number { return this.o.baseMs ?? 15 * 60_000; }
  private get maxMs(): number { return this.o.maxMs ?? 24 * 3600_000; }
  private get maxEntries(): number { return this.o.maxEntries ?? 10_000; }

  private untilOf(f: { n: number; last: number }): number {
    return f.n < this.free ? f.last : f.last + Math.min(this.maxMs, this.baseMs * 2 ** (f.n - this.free));
  }

  /** Forgets entries a day old that are not blocked (a block lasts at most a day, so none is dropped early). */
  private sweep(now: number): void {
    for (const [k, f] of this.fails) if (now - f.last >= this.maxMs && this.untilOf(f) <= now) this.fails.delete(k);
  }

  /** The entry an address counts under: its own, or the shared overflow entry when the table is full. */
  private keyOf(address: string, now: number): string {
    const key = addressKey(address);
    if (this.fails.has(key)) return key;
    if (this.fails.size >= this.maxEntries) this.sweep(now);
    return this.fails.size >= this.maxEntries ? OVERFLOW_KEY : key;
  }

  /** When this address may try again, or undefined when it may now. */
  blockedUntil(address: string, now: Date): Date | undefined {
    const f = this.fails.get(this.keyOf(address, now.getTime()));
    if (!f) return undefined;
    const until = this.untilOf(f);
    return until > now.getTime() ? new Date(until) : undefined;
  }

  /** Takes an attempt from the shared bucket; false means "try again shortly" for everyone. */
  take(now: Date): boolean {
    return this.bucket.take(now);
  }

  failed(address: string, now: Date): void {
    const t = now.getTime();
    const key = this.keyOf(address, t);
    const f = this.fails.get(key);
    const fresh = f === undefined || t - f.last >= this.maxMs;
    this.fails.set(key, { n: fresh ? 1 : f.n + 1, last: t });
  }

  succeeded(address: string): void {
    this.fails.delete(addressKey(address));
  }
}
