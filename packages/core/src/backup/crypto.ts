import { createCipheriv, createDecipheriv, randomBytes, scrypt, type BinaryLike } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { open, rename, rm } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";

/** File header: marks an encrypted Linglot backup, version 1. */
export const BACKUP_HEADER = "LGLBK1";
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const HEAD_LEN = BACKUP_HEADER.length + SALT_LEN + IV_LEN;
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };

export class WrongPassphraseError extends Error {
  constructor() {
    super("Mật khẩu không đúng hoặc tệp sao lưu bị hỏng. Chưa có gì được ghi.");
    this.name = "WrongPassphraseError";
  }
}

function deriveKey(passphrase: BinaryLike, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(typeof passphrase === "string" ? passphrase.normalize("NFC") : passphrase, salt, 32, SCRYPT, (e, key) => (e ? reject(e) : resolve(key)));
  });
}

/** True when the file starts with the `LGLBK1` header. */
export async function isEncryptedBackup(file: string): Promise<boolean> {
  const fh = await open(file, "r");
  try {
    const buf = Buffer.alloc(BACKUP_HEADER.length);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    return bytesRead === buf.length && buf.toString("latin1") === BACKUP_HEADER;
  } finally {
    await fh.close();
  }
}

/** Layout: header | salt(16) | iv(12) | AES-256-GCM ciphertext | tag(16). Key: scrypt N=2^15 r=8 p=1. */
export async function encryptFile(inFile: string, outFile: string, passphrase: string): Promise<void> {
  if (passphrase === "") throw new Error("Mật khẩu không được để trống.");
  const salt = randomBytes(SALT_LEN);
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv("aes-256-gcm", await deriveKey(passphrase, salt), iv);
  const partial = `${outFile}.partial`;
  const head = Buffer.concat([Buffer.from(BACKUP_HEADER, "latin1"), salt, iv]);
  const frame = new Transform({
    construct(cb) { this.push(head); cb(); },
    transform(chunk, _enc, cb) { cb(null, chunk); },
    flush(cb) { cb(null, cipher.getAuthTag()); },
  });
  try {
    await pipeline(createReadStream(inFile), cipher, frame, createWriteStream(partial));
    await rename(partial, outFile);
  } catch (e) {
    await rm(partial, { force: true });
    throw e;
  }
}

/**
 * Decrypts to `outFile`. A wrong passphrase, tampering or truncation throws `WrongPassphraseError`; I/O errors
 * pass through unchanged. No partial output is left.
 */
export async function decryptFile(inFile: string, outFile: string, passphrase: string): Promise<void> {
  const fh = await open(inFile, "r");
  let size: number;
  let head: Buffer;
  let tag: Buffer;
  try {
    size = (await fh.stat()).size;
    if (size < HEAD_LEN + TAG_LEN) throw new WrongPassphraseError();
    head = Buffer.alloc(HEAD_LEN);
    await fh.read(head, 0, HEAD_LEN, 0);
    tag = Buffer.alloc(TAG_LEN);
    await fh.read(tag, 0, TAG_LEN, size - TAG_LEN);
  } finally {
    await fh.close();
  }
  if (head.subarray(0, BACKUP_HEADER.length).toString("latin1") !== BACKUP_HEADER) throw new Error("Đây không phải tệp sao lưu Linglot đã mã hóa.");
  const salt = head.subarray(BACKUP_HEADER.length, BACKUP_HEADER.length + SALT_LEN);
  const iv = head.subarray(BACKUP_HEADER.length + SALT_LEN);
  const decipher = createDecipheriv("aes-256-gcm", await deriveKey(passphrase, salt), iv);
  decipher.setAuthTag(tag);
  const partial = `${outFile}.partial`;
  try {
    if (size === HEAD_LEN + TAG_LEN) throw new WrongPassphraseError();
    await pipeline(createReadStream(inFile, { start: HEAD_LEN, end: size - TAG_LEN - 1 }), decipher, createWriteStream(partial));
    await rename(partial, outFile);
  } catch (e) {
    await rm(partial, { force: true });
    if (e instanceof Error && /authenticate/i.test(e.message)) throw new WrongPassphraseError();
    throw e;
  }
}
