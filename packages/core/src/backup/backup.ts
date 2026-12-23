import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as tar from "tar";
import { parse, stringify } from "yaml";
import { integrityCheck, openDatabase, type Db } from "../db/database.js";
import type { Clock } from "../time/clock.js";
import { writeRestoredMarker } from "./after-restore.js";
import { rebaseStoredPaths } from "./rebase-paths.js";
import { decryptFile, encryptFile, isEncryptedBackup } from "./crypto.js";

const DB_REL = join("db", "linglot.sqlite");
/** The dashboard password (scrypt hash) and its one-time reset code, in `config/`: the admin page writes them. */
export const ADMIN_PASSWORD_FILE = "admin-password";
export const ADMIN_RESET_CODE_FILE = "admin-reset-code";
/**
 * Never packed and never restored: they belong to this machine (secrets protected by DPAPI or a key of this machine,
 * the admin token, the dashboard password and its reset code). Secrets travel only inside a move file (secrets.json at
 * the top of the archive, through the host's export and import).
 */
export const EXCLUDED_CONFIG: ReadonlySet<string> = new Set(["secrets.enc", "secrets.json", "secrets.key", "admin-token", ADMIN_PASSWORD_FILE, ADMIN_RESET_CODE_FILE]);
const SECRETS_ENTRY = "secrets.json";
/**
 * Keys of machine.yaml that belong to the computer, not to the data: the admin page's port (A6, picked by this
 * computer's installer, which made the shortcuts for it), the kind of host, and the folder backups are copied to. A
 * restore keeps this install's values (or their absence) and never takes the source computer's. The admin token and
 * the secrets store are per machine too, and are never packed.
 */
const MACHINE_KEYS = ["adminPort", "adminHost", "adminHosts", "trustedProxies", "host", "backupCopyDir"] as const;

const yamlObject = (text: string): Record<string, unknown> => {
  const v: unknown = parse(text);
  return typeof v === "object" && v !== null && !Array.isArray(v) ? { ...(v as Record<string, unknown>) } : {};
};

/** Puts this install's per-machine values into the archive's machine.yaml before it replaces this one. */
async function keepMachineKeys(restored: string, live: string): Promise<void> {
  if (!existsSync(restored)) return;
  const here = existsSync(live) ? yamlObject(await readFile(live, "utf8")) : {};
  const theirs = yamlObject(await readFile(restored, "utf8"));
  if (MACHINE_KEYS.every((k) => JSON.stringify(theirs[k]) === JSON.stringify(here[k]))) return;
  for (const k of MACHINE_KEYS) {
    if (k in here) theirs[k] = here[k];
    else delete theirs[k];
  }
  await writeFile(restored, stringify(theirs));
}
const MOVED_FILE = "MOVED.txt";

type BackupManifest = {
  createdAt: string;
  version: string;
  host: string;
  includesMedia: boolean;
  forMove: boolean;
  includesSecrets: boolean;
  /** The data folder it was made in: stored file paths start with it. Absent in older backups. */
  dataDir?: string;
  /** Which install made it (a hash of its admin token, which is never packed). Absent in older backups. */
  machine?: string;
};

/** This install's identity: the first 16 hex of the SHA-256 of `config/admin-token` (unique per install, never backed up). */
function machineIdOf(dataDir: string): string | undefined {
  try {
    const token = readFileSync(join(dataDir, "config", "admin-token"), "utf8").trim();
    return token ? createHash("sha256").update(token).digest("hex").slice(0, 16) : undefined;
  } catch {
    return undefined;
  }
}

/** What a machine move needs from the host layer; the composer implements it with the real Host. */
export interface MoveHost {
  /** Every secret, decrypted. */
  secretsExport(): Promise<Record<string, string>>;
  /** Stores the secrets, protected for this machine. */
  secretsImport(values: Record<string, string>): Promise<void>;
  stopService(): Promise<void>;
  disableService(): Promise<void>;
}

type CreateBackupOptions = {
  dataDir: string;
  outFile: string;
  includeMedia: boolean;
  db: Db;
  /** Secrets to pack as secrets.json (machine moves only). */
  secrets?: Record<string, string>;
  forMove?: boolean;
  /** Remove stale staging folders first (default true). prepareMove sweeps once itself. */
  sweep?: boolean;
  clock: Clock;
  version?: string;
  host?: string;
};

/** A staging folder younger than this may belong to a run in progress. */
const STALE_MS = 60 * 60_000;
const STAGING_PREFIXES = [".move-", ".restore-", ".backup-stage-"];
const ALLOWED_TOP = new Set(["db", "config", "zalo", "media", "manifest.json", SECRETS_ENTRY]);

/** Removes staging folders (older than an hour) a crashed or killed run left behind (they may hold plaintext secrets). Call at boot too. */
export async function sweepStaging(dataDir: string, clock: Clock, minAgeMs: number = STALE_MS): Promise<void> {
  if (!existsSync(dataDir)) return;
  for (const n of await readdir(dataDir)) {
    if (!STAGING_PREFIXES.some((p) => n.startsWith(p))) continue;
    const full = join(dataDir, n);
    const st = await stat(full).catch(() => undefined);
    if (st && clock.now().getTime() - st.mtimeMs >= minAgeMs) await rm(full, { recursive: true, force: true });
  }
}

/** Only plain files and folders under the known top-level names; never the machine-bound config files. */
function acceptEntry(path: string, entry: { type?: string }): boolean {
  if (entry.type !== "File" && entry.type !== "Directory") return false;
  const parts = path.replace(/\\/g, "/").split("/").filter((x) => x !== "" && x !== ".");
  const top = parts[0];
  if (top === undefined || !ALLOWED_TOP.has(top)) return false;
  if (top === "config" && parts[1] !== undefined && EXCLUDED_CONFIG.has(parts[1])) return false;
  return true;
}

let chain: Promise<unknown> = Promise.resolve();
/** Runs `fn` after every earlier backup, restore or move has finished (in this process). */
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

/** True while `data/MOVED.txt` exists: the bot and launcher must not start. */
export function isMoved(dataDir: string): boolean {
  return existsSync(join(dataDir, MOVED_FILE));
}

/** Packs the database (a consistent online copy), config, Zalo session and optionally media into a `.tar.gz`. */
async function createBackupUnlocked(o: CreateBackupOptions): Promise<{ file: string; bytes: number }> {
  await mkdir(o.dataDir, { recursive: true });
  if (o.sweep !== false) await sweepStaging(o.dataDir, o.clock);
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
      dataDir: o.dataDir,
      ...((id) => (id ? { machine: id } : {}))(machineIdOf(o.dataDir)),
    };
    await writeFile(join(stage, "manifest.json"), JSON.stringify(manifest, null, 2));
    await mkdir(join(o.outFile, ".."), { recursive: true });
    await tar.create({ gzip: true, file: o.outFile, cwd: stage, portable: true }, await readdir(stage));
    return { file: o.outFile, bytes: (await stat(o.outFile)).size };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

/** `sessionDropped`: the backup came from another computer, so its Zalo session was not restored (sign in with a QR). */
type RestoreResult = { sessionDropped: boolean };

type RestoreOptions = { clock: Clock; file: string; dataDir: string; passphrase?: string; force?: boolean; host?: Pick<MoveHost, "secretsImport"> };

/**
 * Restores a backup into `dataDir`. Refuses when a database is already there unless `force`. Everything is
 * extracted to a temporary folder first and renamed into place, so a wrong passphrase or a damaged file writes nothing.
 * Secrets in the archive go through `host.secretsImport`; the plaintext file is deleted before anything is moved.
 */
async function restoreBackupUnlocked(o: RestoreOptions): Promise<RestoreResult> {
  const dbTarget = join(o.dataDir, DB_REL);
  if (existsSync(dbTarget) && !o.force) throw new Error(`Đã có dữ liệu tại ${o.dataDir}. Dùng --force để ghi đè.`);
  await mkdir(o.dataDir, { recursive: true });
  await sweepStaging(o.dataDir, o.clock);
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
    await tar.extract({ file: archive, cwd: out, preservePaths: false, strict: true, filter: (path, entry) => acceptEntry(path, entry) });
    if (archive !== o.file) await rm(archive, { force: true });
    if (!existsSync(join(out, "manifest.json")) || !existsSync(join(out, DB_REL))) throw new Error("Tệp sao lưu không hợp lệ (thiếu manifest hoặc cơ sở dữ liệu).");

    // Read the secrets into memory and delete the plaintext file at once; they are imported only after the checks pass.
    let secrets: Record<string, string> | undefined;
    const secretsFile = join(out, SECRETS_ENTRY);
    if (existsSync(secretsFile)) {
      secrets = JSON.parse(await readFile(secretsFile, "utf8")) as Record<string, string>;
      await rm(secretsFile, { force: true });
      if (!o.host) throw new Error("Bản sao lưu có chứa bí mật nhưng không có nơi để lưu chúng.");
    }

    const manifest = JSON.parse(await readFile(join(out, "manifest.json"), "utf8")) as Partial<BackupManifest>;
    // Check the restored DB before touching the live folders.
    const check = openDatabase(join(out, DB_REL));
    let result: string;
    try {
      result = integrityCheck(check);
      if (result === "ok" && typeof manifest.dataDir === "string" && manifest.dataDir !== "") rebaseStoredPaths(check, manifest.dataDir, o.dataDir);
    } finally { check.close(); }
    if (result !== "ok") throw new Error(`Cơ sở dữ liệu trong bản sao lưu bị lỗi: ${result}`);
    if (secrets && o.host) await o.host.secretsImport(secrets);

    // Impossible first: an ordinary backup restored on another computer must not make a twin of the old bot on the same
    // Zalo account. Its session stays behind (this computer keeps its own, if any) and the owner signs in with a QR.
    // Only a move file (the old computer is marked moved and stopped) or a backup of this same install carries it.
    const here = machineIdOf(o.dataDir);
    const sessionDropped = manifest.forMove !== true && (manifest.machine === undefined || manifest.machine !== here) && existsSync(join(out, "zalo"));
    if (sessionDropped) await rm(join(out, "zalo"), { recursive: true, force: true });
    // The next start skips what may already have been sent after this backup was made (prefer loss over a duplicate).
    // Written before the first folder is swapped: a restore that fails halfway (a file held by antivirus) may already
    // have put the backup's database in place, and that database must never send its old queue again.
    writeRestoredMarker(o.dataDir, { restoredAt: o.clock.now().toISOString(), ...(manifest.createdAt ? { backupCreatedAt: manifest.createdAt } : {}) });
    for (const name of await readdir(out)) {
      if (name === "manifest.json") continue;
      const from = join(out, name);
      const to = join(o.dataDir, name);
      if (name === "config") {
        await mkdir(to, { recursive: true });
        await keepMachineKeys(join(from, "machine.yaml"), join(to, "machine.yaml"));
        for (const f of await readdir(from)) if (!EXCLUDED_CONFIG.has(f)) await rename(join(from, f), join(to, f)).catch(async () => { await rm(join(to, f), { recursive: true, force: true }); await rename(join(from, f), join(to, f)); });
      } else {
        if (name === "db") await Promise.all(["", "-wal", "-shm"].map((s) => rm(dbTarget + s, { force: true })));
        await rm(to, { recursive: true, force: true });
        await rename(from, to);
      }
    }
    return { sessionDropped };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

type PrepareMoveOptions = {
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
async function prepareMoveUnlocked(o: PrepareMoveOptions): Promise<string> {
  if (o.passphrase.length < 8) throw new Error("Mật khẩu để chuyển máy cần ít nhất 8 ký tự.");
  const stamp = o.clock.now().toISOString().replace(/[-:]/g, "").slice(0, 15);
  const outFile = o.outFile ?? join(o.dataDir, "backups", `linglot-move-${stamp}.lglbk`);
  const secrets = await o.host.secretsExport();
  await mkdir(o.dataDir, { recursive: true });
  await sweepStaging(o.dataDir, o.clock);
  const plain = join(await mkdtemp(join(o.dataDir, ".move-")), "plain.tar.gz");
  try {
    await createBackupUnlocked({ sweep: false, clock: o.clock, dataDir: o.dataDir, outFile: plain, includeMedia: o.includeMedia ?? true, db: o.db, secrets, forMove: true, ...(o.version !== undefined && { version: o.version }), ...(o.hostName !== undefined && { host: o.hostName }) });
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

/** Serialized with every other backup, restore and move in this process. */
export const createBackup = (o: CreateBackupOptions): Promise<{ file: string; bytes: number }> => exclusive(() => createBackupUnlocked(o));
export const restoreBackup = (o: RestoreOptions): Promise<RestoreResult> => exclusive(() => restoreBackupUnlocked(o));
export const prepareMove = (o: PrepareMoveOptions): Promise<string> => exclusive(() => prepareMoveUnlocked(o));
