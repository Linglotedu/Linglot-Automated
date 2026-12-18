import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** The file operations `writePointer` uses (injected in tests to interrupt it between the two steps). */
export type PointerFs = { writeFileSync(path: string, data: string): void; renameSync(from: string, to: string): void };

const REAL_FS: PointerFs = { writeFileSync: (p, d) => writeFileSync(p, d, "utf8"), renameSync };

const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;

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
}
