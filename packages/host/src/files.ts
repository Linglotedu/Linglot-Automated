import { chmod, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";
import { SecretUnreadableError, type SecretMeta, type SecretStore } from "./types.js";

type Entry = { blob: string; setAt: string; expiresAt?: string };
export type Codec = { encode(plain: string): Promise<string>; decode(blob: string): Promise<string> };
type StoreOptions = {
  mode?: number;
  /** Runs on the temp file before it replaces the real one (Windows: restrict the ACL). */
  protect?: (path: string) => Promise<void>;
  /** Called for a secret that cannot be read or a file that had to be set aside. */
  onProblem?: (problem: SecretUnreadableError | Error) => void;
};

const NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/** Writes through a temp file and a rename so a crash never leaves half a file. */
export async function atomicWrite(file: string, text: string, mode?: number, protect?: (path: string) => Promise<void>): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const tmp = join(dirname(file), `.${randomBytes(6).toString("hex")}.tmp`);
  try {
    // Create empty, restrict, and only then write: the secret never sits in a file others could open.
    await (await open(tmp, "wx", mode)).close();
    if (protect) await protect(tmp);
    const fh = await open(tmp, "r+");
    try {
      await fh.writeFile(text, "utf8");
      await fh.sync();
    } finally {
      await fh.close();
    }
    await rename(tmp, file);
    if (mode !== undefined) await chmod(file, mode).catch(() => undefined);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A JSON file `{ NAME: { blob, setAt, expiresAt? } }`; the codec decides how `blob` protects the value. */
export class FileSecretStore implements SecretStore {
  private queue: Promise<unknown> = Promise.resolve();
  /** What was read once, by the protected form it came from: on Windows each reading starts a program, which a PC short of memory refuses. */
  private readonly opened = new Map<string, { blob: string; value: string }>();

  constructor(
    private readonly file: string,
    private readonly codec: Codec,
    private readonly nowIso: () => string,
    private readonly opts: StoreOptions = {},
  ) {}

  /** A corrupt or non-object file is moved aside (never deleted) and treated as empty, so keys can be entered again. */
  private async read(): Promise<Record<string, Entry>> {
    let text: string;
    try {
      text = await readFile(this.file, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw e;
    }
    try {
      const parsed: unknown = JSON.parse(text);
      if (isRecord(parsed)) return parsed as Record<string, Entry>;
    } catch {
      // fall through to the move-aside below
    }
    const aside = `${this.file}.corrupt-${this.nowIso().replace(/[^0-9A-Za-z]/g, "")}`;
    await rename(this.file, aside);
    this.opts.onProblem?.(new Error(`Secrets file was unreadable and was moved to ${aside}`));
    return {};
  }

  private async entry(name: string): Promise<Entry | undefined> {
    const all = await this.read();
    const e = Object.hasOwn(all, name) ? all[name] : undefined;
    return isRecord(e) ? e : undefined;
  }

  private async decode(name: string, entry: Entry): Promise<string | undefined> {
    try {
      if (typeof entry.blob !== "string") throw new Error("missing blob");
      const known = this.opened.get(name);
      if (known?.blob === entry.blob) return known.value;
      const value = await this.codec.decode(entry.blob);
      this.opened.set(name, { blob: entry.blob, value });
      return value;
    } catch (cause) {
      this.opts.onProblem?.(new SecretUnreadableError(name, cause));
      return undefined;
    }
  }

  async get(name: string): Promise<string | undefined> {
    const entry = await this.entry(name);
    return entry === undefined ? undefined : this.decode(name, entry);
  }

  async meta(name: string): Promise<SecretMeta | undefined> {
    const entry = await this.entry(name);
    if (entry === undefined) return undefined;
    const base: SecretMeta = { setAt: entry.setAt, ...(entry.expiresAt === undefined ? {} : { expiresAt: entry.expiresAt }) };
    return (await this.decode(name, entry)) === undefined ? { ...base, unreadable: true } : base;
  }

  async list(): Promise<string[]> {
    return Object.keys(await this.read()).sort();
  }

  set(name: string, value: string, opts?: { expiresAt?: string }): Promise<void> {
    if (!NAME.test(name)) return Promise.reject(new Error(`Invalid secret name: ${name}`));
    const run = async (): Promise<void> => {
      const blob = await this.codec.encode(value);
      const all = await this.read();
      all[name] = { blob, setAt: this.nowIso(), ...(opts?.expiresAt === undefined ? {} : { expiresAt: opts.expiresAt }) };
      await atomicWrite(this.file, JSON.stringify(all, null, 2), this.opts.mode, this.opts.protect);
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }
}
