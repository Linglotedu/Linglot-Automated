import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { chmod, mkdir, open, readFile, stat } from "node:fs/promises";
import { dirname } from "node:path";
import type { Codec } from "./files.js";

/** The key file beside the secrets on a Linux server (mode 0600), used when no key comes from the environment. */
export const SECRETS_KEY_FILE = "secrets.key";
const PREFIX = "v1:";

/** A 32-byte key written as 64 hex characters or as base64; undefined for anything else. */
export function parseKey(text: string): Buffer | undefined {
  const t = text.trim();
  if (/^[0-9a-fA-F]{64}$/.test(t)) return Buffer.from(t, "hex");
  if (/^[A-Za-z0-9+/]{43}=?$/.test(t)) {
    const b = Buffer.from(t, "base64");
    if (b.length === 32) return b;
  }
  return undefined;
}

/**
 * The key for the Linux secrets store. `LINGLOT_SECRETS_KEY` (64 hex or base64 of 32 bytes) wins: then the key never
 * sits in the data volume, so a copy of the volume or a backup of it does not hold it; but losing the variable loses
 * every stored secret. Otherwise `config/secrets.key` is read, or made at once with mode 0600; that only protects a
 * secrets file copied on its own (someone with the whole volume has both). A key file readable by others is narrowed
 * to 0600 with a warning.
 */
export async function loadSecretsKey(o: { keyFile: string; env: Record<string, string | undefined>; warn: (m: string) => void }): Promise<Buffer> {
  const fromEnv = o.env.LINGLOT_SECRETS_KEY;
  if (fromEnv !== undefined && fromEnv !== "") {
    const k = parseKey(fromEnv);
    if (!k) throw new Error("LINGLOT_SECRETS_KEY must be 32 bytes, as 64 hex characters or base64");
    return k;
  }
  try {
    const st = await stat(o.keyFile);
    if (process.platform !== "win32" && (st.mode & 0o077) !== 0) {
      await chmod(o.keyFile, 0o600);
      o.warn(`${o.keyFile} could be read by other users; its mode is now 0600`);
    }
    const k = parseKey(await readFile(o.keyFile, "utf8"));
    if (!k) throw new Error(`${o.keyFile} does not hold a 32-byte key`);
    return k;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  await mkdir(dirname(o.keyFile), { recursive: true });
  const key = randomBytes(32);
  // "wx": never replaces a key another process wrote meanwhile; mode 0600 from the first byte.
  const fh = await open(o.keyFile, "wx", 0o600).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "EEXIST") return undefined;
    throw e;
  });
  if (!fh) return loadSecretsKey(o);
  try {
    await fh.writeFile(`${key.toString("hex")}\n`, "utf8");
    await fh.sync();
  } finally {
    await fh.close();
  }
  return key;
}

/**
 * AES-256-GCM: `v1:` + base64(iv 12 | tag 16 | ciphertext). A value stored before this codec (plain text, the first
 * Linux store) is still read as it is and is encrypted at its next save.
 */
export function aesCodec(getKey: () => Promise<Buffer>): Codec {
  return {
    async encode(plain) {
      const key = await getKey();
      const iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", key, iv);
      const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
      return PREFIX + Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
    },
    async decode(blob) {
      if (!blob.startsWith(PREFIX)) return blob;
      const key = await getKey();
      const raw = Buffer.from(blob.slice(PREFIX.length), "base64");
      if (raw.length < 28) throw new Error("Corrupt secret blob");
      const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
      d.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
    },
  };
}
