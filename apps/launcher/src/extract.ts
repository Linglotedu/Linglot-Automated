import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

/** Extracts a zip into a folder (created if needed); rejects when it cannot. */
export type Extract = (zipFile: string, destDir: string) => Promise<void>;

/**
 * Extracts with Windows' own `tar.exe` (bsdtar, Windows 10 and later; it refuses absolute paths and `..`). The
 * System32 copy is used by full path so another `tar` on PATH (Git's GNU tar cannot read zips) is never picked.
 */
export const tarExtract: Extract = (zipFile, destDir) =>
  new Promise((resolve, reject) => {
    mkdirSync(destDir, { recursive: true });
    const tar = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
    const child = spawn(tar, ["-xf", zipFile, "-C", destDir], { stdio: "ignore", windowsHide: true });
    child.on("error", (e) => reject(new Error(`tar.exe could not start: ${e.message}`)));
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`tar.exe exited with code ${code ?? "none"}`))));
  });
