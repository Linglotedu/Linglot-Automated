import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import * as tar from "tar";
import { integrityCheck, openDatabase, type Db } from "../db/database.js";
import type { Clock } from "../time/clock.js";
import { decryptFile, encryptFile, isEncryptedBackup } from "./crypto.js";

const DB_REL = join("db", "linglot.sqlite");
/** Never packed: they are tied to this machine (DPAPI) or are regenerated. */
const EXCLUDED_CONFIG = new Set(["secrets.enc", "admin-token"]);
const SECRETS_ENTRY = "secrets.json";
export const MOVED_FILE = "MOVED.txt";

export type BackupManifest = {
  createdAt: string;
  version: string;
  host: string;
  includesMedia: boolean;
  forMove: boolean;
  includesSecrets: boolean;
};

/** What a machine move needs from the host layer; the composer implements it with the real Host. */
export interface MoveHost {
  /** Every secret, decrypted. */
  secretsExport(): Promise<Record<string, string>>;
  /** Stores the secrets, protected for this machine. */
  secretsImport(values: Record<string, string>): Promise<void>;
  stopService(): Promise<void>;
  disableService(): Promise<void>;
}

export type CreateBackupOptions = {
  dataDir: string;
  outFile: string;
  includeMedia: boolean;
  db: Db;
  /** Secrets to pack as secrets.json (machine moves only). */
  secrets?: Record<string, string>;
  forMove?: boolean;
  clock: Clock;
  version?: string;
  host?: string;
};

/** True while `data/MOVED.txt` exists: the bot and launcher must not start. */
export function isMoved(dataDir: string): boolean {
  return existsSync(join(dataDir, MOVED_FILE));
}

/** Packs the database (a consistent online copy), config, Zalo session and optionally media into a `.tar.gz`. */
export async function createBackup(o: CreateBackupOptions): Promise<{ file: string; bytes: number }> {
  await mkdir(o.dataDir, { recursive: true });
  const stage = await mkdtemp(join(o.dataDir, ".backup-stage-"));
  try {
    await mkdir(join(stage, "db"), { recursive: true });
    await o.db.backup(join(stage, DB_REL));
    const cfg = join(o.dataDir, "config");
    if (existsSync(cfg)) {
      await cp(cfg, join(stage, "config"), { recursive: true, filter: (src) => !EXCLUDED_CONFIG.has(src.slice(cfg.length + 1)) });
    }
    const session = join(o.dataDir, "zalo", "session.json");
    if (existsSync(session)) {
      await mkdir(join(stage, "zalo"), { recursive: true });
      await cp(session, join(stage, "zalo", "session.json"));
    }
    const media = join(o.dataDir, "media");
    if (o.includeMedia && existsSync(media)) await cp(media, join(stage, "media"), { recursive: true });
    if (o.secrets) await writeFile(join(stage, SECRETS_ENTRY), JSON.stringify(o.secrets), { mode: 0o600 });
    const manifest: BackupManifest = {
      createdAt: o.clock.now().toISOString(),
      version: o.version ?? "0",
      host: o.host ?? "dev",
      includesMedia: o.includeMedia,
      forMove: o.forMove ?? false,
      includesSecrets: o.secrets !== undefined,
    };
    await writeFile(join(stage, "manifest.json"), JSON.stringify(manifest, null, 2));
    await mkdir(join(o.outFile, ".."), { recursive: true });
    await tar.create({ gzip: true, file: o.outFile, cwd: stage, portable: true }, await readdir(stage));
    return { file: o.outFile, bytes: (await stat(o.outFile)).size };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

export type RestoreOptions = { file: string; dataDir: string; passphrase?: string; force?: boolean; host?: Pick<MoveHost, "secretsImport"> };

/**
 * Restores a backup into `dataDir`. Refuses when a database is already there unless `force`. Everything is
 * extracted to a temporary folder first and renamed into place, so a wrong passphrase or a damaged file writes nothing.
 * Secrets in the archive go through `host.secretsImport`; the plaintext file is deleted before anything is moved.
 */
export async function restoreBackup(o: RestoreOptions): Promise<void> {
  const dbTarget = join(o.dataDir, DB_REL);
  if (existsSync(dbTarget) && !o.force) throw new Error(`Đã có dữ liệu tại ${o.dataDir}. Dùng --force để ghi đè.`);
  await mkdir(o.dataDir, { recursive: true });
  const work = await mkdtemp(join(o.dataDir, ".restore-"));
  try {
    let archive = o.file;
    if (await isEncryptedBackup(o.file)) {
      if (!o.passphrase) throw new Error("Tệp sao lưu này được mã hóa. Cần nhập mật khẩu.");
      archive = join(work, "plain.tar.gz");
      await decryptFile(o.file, archive, o.passphrase);
    }
    const out = join(work, "out");
    await mkdir(out);
    await tar.extract({ file: archive, cwd: out });
    if (archive !== o.file) await rm(archive, { force: true });
    if (!existsSync(join(out, "manifest.json")) || !existsSync(join(out, DB_REL))) throw new Error("Tệp sao lưu không hợp lệ (thiếu manifest hoặc cơ sở dữ liệu).");

    const secretsFile = join(out, SECRETS_ENTRY);
    if (existsSync(secretsFile)) {
      const values = JSON.parse(await readFile(secretsFile, "utf8")) as Record<string, string>;
      await rm(secretsFile, { force: true });
      if (!o.host) throw new Error("Bản sao lưu có chứa bí mật nhưng không có nơi để lưu chúng.");
      await o.host.secretsImport(values);
    }

    // Check the restored DB before touching the live folders.
    const check = openDatabase(join(out, DB_REL));
    let result: string;
    try { result = integrityCheck(check); } finally { check.close(); }
    if (result !== "ok") throw new Error(`Cơ sở dữ liệu trong bản sao lưu bị lỗi: ${result}`);

    for (const name of await readdir(out)) {
      if (name === "manifest.json") continue;
      const from = join(out, name);
      const to = join(o.dataDir, name);
      if (name === "config") {
        await mkdir(to, { recursive: true });
        for (const f of await readdir(from)) await rename(join(from, f), join(to, f)).catch(async () => { await rm(join(to, f), { recursive: true, force: true }); await rename(join(from, f), join(to, f)); });
      } else {
        if (name === "db") await Promise.all(["", "-wal", "-shm"].map((s) => rm(dbTarget + s, { force: true })));
        await rm(to, { recursive: true, force: true });
        await rename(from, to);
      }
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export type PrepareMoveOptions = {
  dataDir: string;
  db: Db;
  host: MoveHost;
  passphrase: string;
  includeMedia?: boolean;
  clock: Clock;
  outFile?: string;
  version?: string;
  hostName?: string;
};

/**
 * Prepares moving to another machine. Order: encrypted archive with secrets, then MOVED.txt, then disable the
 * service, then stop it LAST (the process doing this may be killed by the stop). Returns the archive path.
 */
export async function prepareMove(o: PrepareMoveOptions): Promise<string> {
  if (o.passphrase.length < 8) throw new Error("Mật khẩu để chuyển máy cần ít nhất 8 ký tự.");
  const stamp = o.clock.now().toISOString().replace(/[-:]/g, "").slice(0, 15);
  const outFile = o.outFile ?? join(o.dataDir, "backups", `linglot-move-${stamp}.lglbk`);
  const secrets = await o.host.secretsExport();
  await mkdir(o.dataDir, { recursive: true });
  const plain = join(await mkdtemp(join(o.dataDir, ".move-")), "plain.tar.gz");
  try {
    await createBackup({ clock: o.clock, dataDir: o.dataDir, outFile: plain, includeMedia: o.includeMedia ?? true, db: o.db, secrets, forMove: true, ...(o.version !== undefined && { version: o.version }), ...(o.hostName !== undefined && { host: o.hostName }) });
    await mkdir(join(outFile, ".."), { recursive: true });
    await encryptFile(plain, outFile, o.passphrase);
  } finally {
    await rm(join(plain, ".."), { recursive: true, force: true });
  }
  await writeFile(join(o.dataDir, MOVED_FILE), `Dữ liệu đã được chuyển sang máy khác lúc ${o.clock.now().toISOString()}.\nBản sao lưu: ${outFile}\nXóa tệp này nếu muốn chạy lại trên máy này.\n`);
  await o.host.disableService();
  await o.host.stopService();
  return outFile;
}
