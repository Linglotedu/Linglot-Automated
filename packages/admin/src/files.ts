import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

export type ListedFile = { name: string; path: string; bytes: number; at: Date };

/** The newest file in `dir` whose name matches `re` (by modification time), or undefined. Only plain files, never a path from a request. */
export function newestFile(dir: string, re: RegExp): ListedFile | undefined {
  if (!existsSync(dir)) return undefined;
  let best: ListedFile | undefined;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (!e.isFile() || !re.test(e.name)) continue;
    const path = join(dir, e.name);
    const st = statSync(path);
    if (!best || st.mtimeMs > best.at.getTime() || (st.mtimeMs === best.at.getTime() && e.name > best.name)) best = { name: e.name, path, bytes: st.size, at: st.mtime };
  }
  return best;
}

/** `12 KB`, `3.4 MB`. */
export const sizeVi = (b: number): string => (b >= 1_048_576 ? `${(b / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.ceil(b / 1024))} KB`);

export const SUPPORT_RE = /^linglot-bao-loi-\d{8}T\d{6}\.zip$/;
export const MOVE_RE = /^linglot-move-[0-9A-Za-z-]+\.lglbk$/;
