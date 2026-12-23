import { foldVi, normalizeVi } from "@linglot/core";
import { resolveName, type RosterName } from "../matching.js";

/*
 * What a class's file says about a lesson: who was absent (tab DANH SÁCH, one column per date) and what was taught (tab GV CHÍNH).
 * Pure: rows in, facts out. The files are laid out by people, each in their own way, so only what is certain is read; anything
 * else is left out, never guessed.
 */

const NAME_HEADERS = new Set(["ho ten", "ho va ten"]);
/** "21/12", "21/12/2026", "21-12": the date of day `d` and month `m`; a longer number is not. */
const dateIn = (cell: string, d: number, m: number): boolean => new RegExp(`(?<![\\d/.-])0?${d}[/.-]0?${m}(?!\\d)`, "u").test(cell);
const parts = (date: string): [number, number] => [Number(date.slice(8, 10)), Number(date.slice(5, 7))];

/**
 * Marks that surely mean absent: words, the short codes, "no" of an ok/no column. "x", "p" and colours mean different things in
 * different files, so they say nothing here; "muộn" is late, not absent.
 */
const ABSENT = /^(?:v|vp|vcp|vkp|kp|cp|no)$|^(?:vang|nghi|absent|off)\b(?!.*\bmuon\b)/u;
/** A row that numbers the sessions: "Thứ tự buổi | 1 | 2 | …". */
const SESSION_ROW = /^(?:thu tu buoi|stt buoi|buoi(?: so| thu)?|session)$/u;

/** The lesson the column is for: by its date, else by its number in the session row (a file whose date row is left empty). */
function columnOf(rows: string[][], headRow: number, nameCol: number, date: string, n: number | undefined): number {
  const [d, m] = parts(date);
  // The dates stand in the header row, or in the row above or below it.
  for (const r of [headRow, headRow - 1, headRow + 1]) {
    const col = (rows[r] ?? []).findIndex((c, i) => i !== nameCol && c.trim().length <= 24 && dateIn(c, d, m));
    if (col >= 0) return col;
  }
  if (n === undefined) return -1;
  for (const r of [headRow - 1, headRow - 2, headRow + 1]) {
    const row = rows[r] ?? [];
    if (!row.some((c) => SESSION_ROW.test(foldVi(c).trim()))) continue;
    const col = row.findIndex((c, i) => i !== nameCol && c.trim() === String(n));
    // A date written over that column that is another day's: the numbers are not this lesson's.
    const written = (rows[headRow]?.[col] ?? "").trim();
    if (col >= 0 && (written === "" || dateIn(written, d, m))) return col;
  }
  return -1;
}

/**
 * Who was absent from a lesson, by the ids of the class list. The column is found by the lesson's date, else by its number `n`
 * in the course. A ticked box reads TRUE and an empty one FALSE: FALSE is an absence only once the lesson was `held`, since
 * the boxes of the lessons to come are empty too. Undefined when the tab has no column for the lesson, or nothing in it yet.
 * A name two students could be is left out.
 */
export function absentIn(rows: string[][], date: string, roster: RosterName[], o: { n?: number; held?: boolean } = {}): string[] | undefined {
  const [d, m] = parts(date);
  const headRow = rows.findIndex((r) => r.some((c) => NAME_HEADERS.has(foldVi(c).trim())));
  if (headRow < 0) return undefined;
  const nameCol = (rows[headRow] ?? []).findIndex((c) => NAME_HEADERS.has(foldVi(c).trim()));
  const col = columnOf(rows, headRow, nameCol, date, o.n);
  if (col < 0) return undefined;
  const boxes = rows.slice(headRow + 1).some((r) => /^(?:true|false)$/u.test(foldVi(r[col] ?? "").trim()));
  if (boxes && o.held !== true) return undefined;
  const out: string[] = [];
  let marks = 0;
  for (const r of rows.slice(headRow + 1)) {
    const mark = foldVi(r[col] ?? "").trim();
    const name = normalizeVi(r[nameCol] ?? "").trim();
    if (mark === "" || name === "" || dateIn(mark, d, m) || SESSION_ROW.test(foldVi(r[0] ?? "").trim())) continue;
    marks++;
    if (!ABSENT.test(mark) && mark !== "false") continue;
    const s = resolveName(name, roster);
    if (s.ok && !out.includes(s.student.id)) out.push(s.student.id);
  }
  return marks === 0 ? undefined : out;
}

export type LessonNotes = { content?: string; homework?: string; recordingUrl?: string };

const CONTENT = /^(?:\d+\s*[.)/-]\s*)?noi dung(?!\s+(?:(?:buoi\s+)?(?:sau|tiep)|du kien))(?:\s+(?:bai hoc|buoi hoc|bai giang|hom nay|hoc))?\b/u;
const HOMEWORK = /^(?:\d+\s*[.)/-]\s*)?(?:bai tap(?: ve nha)?|btvn|dan do(?: ve nha)?|homework)\b/u;
const RECORD = /^(?:\d+\s*[.)/-]\s*)?(?:link\s+)?(?:record|recording|ghi hinh)\b/u;
/** The headcount's row: its "11/11" is no date. */
const HEADCOUNT = /^(?:\d+\s*[.)/-]\s*)?(?:si so|diem danh|attendance|headcount)\b/u;
const isHeadcount = (row: string[]): boolean => HEADCOUNT.test(foldVi(row.find((c) => c.trim() !== "") ?? "").trim());
const URL = /https?:\/\/[^\s<>"'()]+/u;
/** A report written as a block of rows under its date is at most this long. */
const BLOCK = 14;

/** A heading with a date ("Buổi 10 ngày 18/12", "18/12/2026"); "Sĩ số: 4/4" is none. */
const otherDay = (c: string): boolean => c.length <= 80 && /^(?:.*\b(?:buoi|ngay|thu [2-7]|bao cao)\b.*)?(?<![\d/.-])\d{1,2}[/.-]\d{1,2}(?!\d)/u.test(foldVi(c).trim()) && !CONTENT.test(foldVi(c).trim()) && !HOMEWORK.test(foldVi(c).trim());

const clean = (s: string): string | undefined => {
  const t = normalizeVi(s).replace(/^[\s:：–-]+/u, "").replace(/\s+/gu, " ").trim();
  return t === "" ? undefined : t.slice(0, 400);
};
/** The text after the label: in the same cell ("Nội dung: Unit 5"), else the next filled cell of the row. */
function valueAfter(row: string[], i: number, label: RegExp): string | undefined {
  const cell = normalizeVi(row[i] ?? "");
  const folded = foldVi(cell);
  const same = clean(cell.slice(label.exec(folded)?.[0].length ?? 0));
  return same ?? clean(row.slice(i + 1).find((c) => c.trim() !== "") ?? "");
}

/**
 * What the tab says was taught on `date`. Two layouts are read: one row per lesson under a header ("Nội dung", "BTVN", "Record"), and
 * a block of labelled rows under or beside the date.
 */
export function lessonIn(rows: string[][], date: string): LessonNotes {
  const [d, m] = parts(date);
  const out: LessonNotes = {};
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r] ?? [];
    if (isHeadcount(row) || !row.some((c) => c.length <= 80 && dateIn(c, d, m))) continue;
    for (const [key, label] of [["content", CONTENT], ["homework", HOMEWORK], ["recordingUrl", RECORD]] as const) {
      if (out[key] !== undefined) continue;
      let value: string | undefined;
      for (let h = r - 1; h >= 0 && value === undefined; h--) {
        const col = (rows[h] ?? []).findIndex((c) => c.length <= 40 && label.test(foldVi(c).trim()));
        if (col >= 0 && (rows[h] ?? []).filter((c) => c.trim() !== "").length >= 3) value = clean(row[col] ?? "");
        if (col >= 0) break;
      }
      for (let b = r; b < Math.min(rows.length, r + BLOCK) && value === undefined; b++) {
        // The next lesson's block begins at the next date.
        if (b > r && !isHeadcount(rows[b] ?? []) && (rows[b] ?? []).some((c) => otherDay(c) && !dateIn(c, d, m))) break;
        const col = (rows[b] ?? []).findIndex((c) => label.test(foldVi(c).trim()));
        if (col >= 0) value = valueAfter(rows[b] ?? [], col, label);
      }
      const url = key === "recordingUrl" ? URL.exec(value ?? "")?.[0] : undefined;
      if (key === "recordingUrl" ? url !== undefined : value !== undefined) out[key] = (url ?? value) as string;
    }
  }
  return out;
}
