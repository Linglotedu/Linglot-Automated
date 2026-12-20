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
 * Marks that surely mean absent. "x", "p" and colours mean different things in different files, so they say nothing here; "muộn"
 * is late, not absent.
 */
const ABSENT = /^(?:v|vp|vcp|vkp|kp|cp)$|^(?:vang|nghi|absent|off)\b(?!.*\bmuon\b)/u;

/**
 * Who was absent on `date`, by the ids of the class list. Undefined when the tab has no column for that day, or nothing in it yet.
 * A name two students could be is left out.
 */
export function absentIn(rows: string[][], date: string, roster: RosterName[]): string[] | undefined {
  const [d, m] = parts(date);
  const headRow = rows.findIndex((r) => r.some((c) => NAME_HEADERS.has(foldVi(c).trim())));
  if (headRow < 0) return undefined;
  const head = rows[headRow] ?? [];
  const nameCol = head.findIndex((c) => NAME_HEADERS.has(foldVi(c).trim()));
  // The dates stand in the header row, or in the row above or below it.
  let col = -1;
  for (const r of [headRow, headRow - 1, headRow + 1]) {
    if (col < 0) col = (rows[r] ?? []).findIndex((c, i) => i !== nameCol && c.trim().length <= 24 && dateIn(c, d, m));
  }
  if (col < 0) return undefined;
  const out: string[] = [];
  let marks = 0;
  for (const r of rows.slice(headRow + 1)) {
    const mark = foldVi(r[col] ?? "").trim();
    const name = normalizeVi(r[nameCol] ?? "").trim();
    if (mark === "" || name === "" || dateIn(mark, d, m)) continue;
    marks++;
    if (!ABSENT.test(mark)) continue;
    const s = resolveName(name, roster);
    if (s.ok && !out.includes(s.student.id)) out.push(s.student.id);
  }
  return marks === 0 ? undefined : out;
}

export type LessonNotes = { content?: string; homework?: string; recordingUrl?: string };

const CONTENT = /^(?:\d+\s*[.)/-]\s*)?noi dung(?!\s+(?:buoi\s+)?(?:sau|tiep))(?:\s+(?:bai hoc|buoi hoc|bai giang|hom nay))?\b/u;
const HOMEWORK = /^(?:\d+\s*[.)/-]\s*)?(?:bai tap(?: ve nha)?|btvn|dan do|homework)\b/u;
const RECORD = /^(?:\d+\s*[.)/-]\s*)?(?:link\s+)?(?:record|recording|ghi hinh)\b/u;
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
    if (!row.some((c) => c.length <= 80 && dateIn(c, d, m))) continue;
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
        if (b > r && (rows[b] ?? []).some((c) => otherDay(c) && !dateIn(c, d, m))) break;
        const col = (rows[b] ?? []).findIndex((c) => label.test(foldVi(c).trim()));
        if (col >= 0) value = valueAfter(rows[b] ?? [], col, label);
      }
      const url = key === "recordingUrl" ? URL.exec(value ?? "")?.[0] : undefined;
      if (key === "recordingUrl" ? url !== undefined : value !== undefined) out[key] = (url ?? value) as string;
    }
  }
  return out;
}
