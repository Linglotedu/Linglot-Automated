import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";
import type { SecretMeta, SecretStore } from "./types.js";

type Entry = { blob: string; setAt: string; expiresAt?: string };
export type Codec = { encode(plain: string): Promise<string>; decode(blob: string): Promise<string> };

const NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/** Writes through a temp file and a rename so a crash never leaves half a file. */
export async function atomicWrite(file: string, text: string, mode?: number): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const tmp = join(dirname(file), `.${randomBytes(6).toString("hex")}.tmp`);
  try {
    await writeFile(tmp, text, { encoding: "utf8", ...(mode === undefined ? {} : { mode }) });
    await rename(tmp, file);
    if (mode !== undefined) await chmod(file, mode).catch(() => undefined);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

/** A JSON file `{ NAME: { blob, setAt, expiresAt? } }`; the codec decides how `blob` protects the value. */
export class FileSecretStore implements SecretStore {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly file: string,
    private readonly codec: Codec,
    private readonly nowIso: () => string,
    private readonly mode?: number,
  ) {}

  private async read(): Promise<Record<string, Entry>> {
    try {
      return JSON.parse(await readFile(this.file, "utf8")) as Record<string, Entry>;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw e;
    }
  }

  async get(name: string): Promise<string | undefined> {
    const entry = (await this.read())[name];
    return entry === undefined ? undefined : this.codec.decode(entry.blob);
  }

  async meta(name: string): Promise<SecretMeta | undefined> {
    const entry = (await this.read())[name];
    if (entry === undefined) return undefined;
    return { setAt: entry.setAt, ...(entry.expiresAt === undefined ? {} : { expiresAt: entry.expiresAt }) };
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
      await atomicWrite(this.file, JSON.stringify(all, null, 2), this.mode);
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }
}
