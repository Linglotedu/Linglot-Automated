import { foldVi, normalizeVi } from "@linglot/core";

export type RosterEntry = { name: string; /** 1-based sheet row. */ row: number };

const HEADERS = new Set(["ho ten", "ho va ten"]);
/** Cells that are not names: only digits and punctuation, or a joining note such as "Vào từ 8/10". */
const NOT_A_NAME = /^[\d\s.,/\-:]*$/u;
const JOIN_NOTE = /^vao tu\b/u;
/** The mark of somebody who left ("Nguyễn An (nghỉ từ 22/12)"): the row stays, the person is no student of the class any more. */
const LEFT = /\(nghi tu\b/u;
export const isLeft = (cell: string): boolean => LEFT.test(foldVi(cell));

/** The line over those who left, below the list. */
export const LEFT_TITLE = "HỌC SINH ĐÃ NGHỈ";
export const isLeftTitle = (cell: string): boolean => foldVi(cell).startsWith(foldVi(LEFT_TITLE));

/** Where the names stand: the first row with a "họ tên" cell and its column, both 0-based. */
export function listPlace(rows: string[][]): { header: number; column: number } | undefined {
  for (let header = 0; header < rows.length; header++) {
    const column = (rows[header] ?? []).findIndex((cell) => HEADERS.has(foldVi(cell ?? "")));
    if (column >= 0) return { header, column };
  }
  return undefined;
}

/**
 * Reads the names from the DANH SÁCH tab. The header row is the first one with a cell that folds to "họ tên" (or "họ và tên");
 * the names are that column's non-empty cells below it, until two empty rows in a row or the line over those who left. Numbers, joining notes and those marked as gone are skipped.
 */
export function parseDanhSach(rows: string[][]): RosterEntry[] {
  const at = listPlace(rows);
  if (at === undefined) return [];
  const { header, column } = at;
  const out: RosterEntry[] = [];
  let empty = 0;
  for (let r = header + 1; r < rows.length && empty < 2; r++) {
    const cell = normalizeVi(rows[r]?.[column] ?? "");
    if (cell === "") {
      empty++;
      continue;
    }
    if (isLeftTitle(cell)) break;
    empty = 0;
    if (NOT_A_NAME.test(cell) || JOIN_NOTE.test(foldVi(cell)) || isLeft(cell)) continue;
    out.push({ name: cell, row: r + 1 });
  }
  return out;
}
