import { foldVi, normalizeVi } from "@linglot/core";

export type RosterEntry = { name: string; /** 1-based sheet row. */ row: number };

const HEADERS = new Set(["ho ten", "ho va ten"]);
/** Cells that are not names: only digits and punctuation, or a joining note such as "Vào từ 8/10". */
const NOT_A_NAME = /^[\d\s.,/\-:]*$/u;
const JOIN_NOTE = /^vao tu\b/u;

/**
 * Reads the names from the DANH SÁCH tab. The header row is the first one with a cell that folds to "họ tên" (or "họ và tên");
 * the names are that column's non-empty cells below it, until two empty rows in a row. Numbers and joining notes are skipped.
 */
export function parseDanhSach(rows: string[][]): RosterEntry[] {
  let header = -1;
  let column = -1;
  for (let r = 0; r < rows.length && header < 0; r++) {
    const c = (rows[r] ?? []).findIndex((cell) => HEADERS.has(foldVi(cell ?? "")));
    if (c >= 0) {
      header = r;
      column = c;
    }
  }
  if (header < 0) return [];
  const out: RosterEntry[] = [];
  let empty = 0;
  for (let r = header + 1; r < rows.length && empty < 2; r++) {
    const cell = normalizeVi(rows[r]?.[column] ?? "");
    if (cell === "") {
      empty++;
      continue;
    }
    empty = 0;
    if (NOT_A_NAME.test(cell) || JOIN_NOTE.test(foldVi(cell))) continue;
    out.push({ name: cell, row: r + 1 });
  }
  return out;
}
