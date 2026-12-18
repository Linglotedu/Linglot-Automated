import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";

/** The file operations `writePointer` uses (injected in tests to interrupt it between the two steps). */
export type PointerFs = { writeFileSync(path: string, data: string): void; renameSync(from: string, to: string): void };

/** Writes and fsyncs, so a power cut cannot leave an empty file behind after the rename. */
export function writeFileSynced(path: string, data: string): void {
  const fd = openSync(path, "w");
  try {
    writeSync(fd, data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** Best effort: flush the directory entry (Windows refuses to open a directory; that is fine). */
export function syncDir(dir: string): void {
  try {
    const fd = openSync(dir, "r");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    // not supported here
  }
}

const REAL_FS: PointerFs = { writeFileSync: writeFileSynced, renameSync };

const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;

/** Written into `versions/<v>/` after the SHA-256 check (shared with the installer and the launcher's recovery). */
export const VERIFIED_FILE = "VERIFIED";

export const pointerFile = (root: string): string => join(root, "current.txt");
export const versionDir = (root: string, version: string): string => join(root, "versions", version);

/** The version `current.txt` names, or null when the file is missing, empty or not a plain version string. */
export function readPointer(root: string, file: string = pointerFile(root)): string | null {
  try {
    const v = readFileSync(file, "utf8").trim();
    return VERSION.test(v) ? v : null;
  } catch {
    return null;
  }
}

/** Points `current.txt` at `version`: writes `current.txt.tmp`, then renames it over `current.txt` (atomic on one NTFS volume). */
export function writePointer(root: string, version: string, fs: PointerFs = REAL_FS, file: string = pointerFile(root)): void {
  if (!VERSION.test(version)) throw new Error(`Not a version name: ${version}`);
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, `${version}\n`);
  fs.renameSync(temp, file);
  syncDir(dirname(file));
}

/**
 * The newest `<parent>/<v>/<file>` on disk, for when the pointer is unreadable. `rank` returns a sort key for a version
 * folder (undefined = not usable); the default is the file's modification time.
 */
export function newestVersion(parent: string, file: string, rank?: (dir: string) => number | undefined): string | null {
  let best: { v: string; key: number } | undefined;
  try {
    for (const e of readdirSync(parent, { withFileTypes: true })) {
      if (!e.isDirectory() || !VERSION.test(e.name) || !existsSync(join(parent, e.name, file))) continue;
      const key = rank ? rank(join(parent, e.name)) : statSync(join(parent, e.name, file)).mtimeMs;
      if (key !== undefined && (best === undefined || key > best.key)) best = { v: e.name, key };
    }
  } catch {
    return null;
  }
  return best?.v ?? null;
}
