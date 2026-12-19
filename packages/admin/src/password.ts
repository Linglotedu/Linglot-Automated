import { createHmac, randomBytes, randomInt, scryptSync, timingSafeEqual } from "node:crypto";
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

  /** Writes a one-time reset code (hashed) and returns it for the console to print: `ABCD-EFGH`. */
  createResetCode(now: Date): string {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let code = "";
    for (let i = 0; i < 8; i++) code += alphabet[randomInt(alphabet.length)];
    const shown = `${code.slice(0, 4)}-${code.slice(4)}`;
    writePrivate(join(this.configDir, RESET_CODE_FILE), { ...makeHash(code, now), expiresAt: new Date(now.getTime() + RESET_CODE_MS).toISOString() });
    return shown;
  }

  /** True once for a good, unexpired code; the code is deleted when it is used or found expired. */
  useResetCode(given: string, now: Date): boolean {
    const file = join(this.configDir, RESET_CODE_FILE);
    const raw = readJson<Partial<Hashed> & { expiresAt?: string }>(file);
    const expiresAt = raw?.expiresAt;
    const h = raw;
    if (!isHashed(h) || typeof expiresAt !== "string") return false;
    if (new Date(expiresAt).getTime() <= now.getTime()) {
      rmSync(file, { force: true });
      return false;
    }
    const code = given.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (code.length !== 8 || !matches(h, code)) return false;
    rmSync(file, { force: true });
    return true;
  }
}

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

/**
 * Failed attempts, per address (the socket's own address, or the client named by a trusted proxy; IPv6 by /64). After
 * 5 failures the address waits 15 minutes and each further failure doubles its wait (at most a day); a success, or a
 * day without failures, forgets it. Only an address's own failures ever block it. Across all addresses, failures above
 * `overall` per 15 minutes block nobody: `failed` answers `flood`, and the caller slows that failed answer and raises
 * one alert. The table is bounded: when full it drops the least recently failed entry that is not blocked (if every
 * entry is blocked, the one whose block ends soonest); it never refuses an address it has not seen. In memory only.
 */
export class LoginLimit {
  private readonly fails = new Map<string, { n: number; last: number }>();
  private recent: number[] = [];
  constructor(private readonly o: { free?: number; baseMs?: number; maxMs?: number; overall?: number; windowMs?: number; maxEntries?: number } = {}) {}

  private get free(): number { return this.o.free ?? 5; }
  private get baseMs(): number { return this.o.baseMs ?? 15 * 60_000; }
  private get maxMs(): number { return this.o.maxMs ?? 24 * 3600_000; }
  private get windowMs(): number { return this.o.windowMs ?? 15 * 60_000; }
  private get maxEntries(): number { return this.o.maxEntries ?? 10_000; }

  private untilOf(f: { n: number; last: number }): number {
    return f.n < this.free ? f.last : f.last + Math.min(this.maxMs, this.baseMs * 2 ** (f.n - this.free));
  }

  /** When this address may try again, or undefined when it may now. */
  blockedUntil(address: string, now: Date): Date | undefined {
    const key = addressKey(address);
    const f = this.fails.get(key);
    if (!f) return undefined;
    if (now.getTime() - f.last >= this.maxMs) {
      this.fails.delete(key);
      return undefined;
    }
    const until = this.untilOf(f);
    return until > now.getTime() ? new Date(until) : undefined;
  }

  /** Counts a failure; `flood` when failures across all addresses are above the ceiling (slow down, alert). */
  failed(address: string, now: Date): { flood: boolean } {
    const t = now.getTime();
    const key = addressKey(address);
    const f = this.fails.get(key);
    const fresh = f === undefined || t - f.last >= this.maxMs;
    if (f === undefined && this.fails.size >= this.maxEntries) this.makeRoom(t);
    this.fails.delete(key); // re-inserted last: the map's order is least recently failed first
    this.fails.set(key, { n: fresh ? 1 : f.n + 1, last: t });
    this.recent = this.recent.filter((x) => x > t - this.windowMs);
    this.recent.push(t);
    return { flood: this.o.overall !== undefined && this.recent.length > this.o.overall };
  }

  private makeRoom(now: number): void {
    for (const [k, f] of this.fails) {
      if (this.untilOf(f) <= now) {
        this.fails.delete(k);
        return;
      }
    }
    let soonest: [string, number] | undefined;
    for (const [k, f] of this.fails) {
      const u = this.untilOf(f);
      if (soonest === undefined || u < soonest[1]) soonest = [k, u];
    }
    if (soonest) this.fails.delete(soonest[0]);
  }

  succeeded(address: string): void {
    this.fails.delete(addressKey(address));
  }
}
