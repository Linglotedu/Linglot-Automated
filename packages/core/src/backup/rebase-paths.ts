import type { Db } from "../db/database.js";

const q = (name: string): string => `"${name.replaceAll('"', '""')}"`;
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const jsonForm = (s: string): string => JSON.stringify(s).slice(1, -1);
const trimmed = (dir: string): string => dir.replace(/[\\/]+$/u, "");

/**
 * `text` with every file path under the data folder `from` written as it is under `to`, with that system's separator:
 * a path stored as it is, or inside JSON (where a backslash is doubled).
 */
export function rebasePath(text: string, from: string, to: string): string {
  const [old, now] = [trimmed(from), trimmed(to)];
  const windows = old.includes("\\");
  const sep = now.includes("\\") ? "\\" : "/";
  const forms = windows ? [{ root: jsonForm(old), cut: "\\\\", json: true }, { root: old, cut: "\\", json: false }] : [{ root: old, cut: "/", json: false }];
  const inJson = /^\s*[[{]/u.test(text);
  let out = text;
  for (const f of forms) {
    // The rest of the path ends where the string that holds it does.
    const re = new RegExp(`${esc(f.root)}((?:${esc(f.cut)}|/)[^"\\r\\n]*|(?=["\\r\\n]|$))`, windows ? "giu" : "gu");
    out = out.replace(re, (_, rest: string) => {
      const path = now + rest.replaceAll(f.cut, "/").replaceAll("/", sep);
      return f.json || (!windows && inJson) ? jsonForm(path) : path;
    });
  }
  return out;
}

/**
 * The files of a data folder are kept in the database by their full path. When the data comes from another folder (another
 * computer, or Windows to Linux) those paths are rewritten, so the photos and marked pages of before are still found.
 */
export function rebaseStoredPaths(db: Db, from: string, to: string): number {
  if (trimmed(from) === trimmed(to)) return 0;
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE 'CREATE VIRTUAL%'").all() as { name: string }[];
  const [plain, inJson] = [trimmed(from), jsonForm(trimmed(from))];
  let changed = 0;
  db.transaction(() => {
    for (const { name } of tables) {
      const columns = (db.prepare(`PRAGMA table_info(${q(name)})`).all() as { name: string; type: string }[]).filter((c) => /TEXT|CHAR|^$/iu.test(c.type));
      for (const c of columns) {
        const values = db.prepare(`SELECT DISTINCT ${q(c.name)} AS v FROM ${q(name)} WHERE typeof(${q(c.name)}) = 'text' AND (instr(lower(${q(c.name)}), lower(?)) > 0 OR instr(lower(${q(c.name)}), lower(?)) > 0)`).all(plain, inJson) as { v: string }[];
        if (values.length === 0) continue;
        const set = db.prepare(`UPDATE ${q(name)} SET ${q(c.name)} = ? WHERE ${q(c.name)} = ?`);
        for (const { v } of values) {
          const next = rebasePath(v, from, to);
          if (next !== v) changed += set.run(next, v).changes;
        }
      }
    }
  })();
  return changed;
}
