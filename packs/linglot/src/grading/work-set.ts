import { foldVi } from "@linglot/core";

/** One book page that was set, with the exercises named for it (none named: the whole page, as far as the words say). */
export type SetPage = { page: number; exercises?: string[] };

const JOIN = String.raw`\s*(?:-|–|,|&|\+|va|and|den|to)\s*`;
const PAGE_RE = new RegExp(String.raw`(?:^|[^a-z])(?:trang|tr|pages?|pp?)\.?\s*(\d{1,4}(?:${JOIN}\d{1,4})*)`, "gu");
const EXERCISE_RE = new RegExp(String.raw`(?:^|[^a-z])(?:bai|exercises?|exs?)\.?\s*(\d{1,3}[a-h]?(?:${JOIN}\d{1,3}[a-h]?)*)(?![a-z\d])`, "gu");

/** "24-26, 28" → 24, 25, 26, 28. A range counts only up to ten; a longer one is taken as its first number. */
function listOf(s: string): string[] {
  const out: string[] = [];
  for (const part of s.split(/\s*(?:,|&|\+|\bva\b|\band\b)\s*/u)) {
    const range = /^(\d{1,4})\s*(?:-|–|den|to)\s*(\d{1,4})$/u.exec(part.trim());
    if (range) {
      const [a, b] = [Number(range[1]), Number(range[2])];
      if (b >= a && b - a < 10) for (let n = a; n <= b; n++) out.push(String(n));
      else out.push(String(a));
    } else if (/^\d{1,4}[a-h]?$/u.test(part.trim())) out.push(part.trim());
  }
  return [...new Set(out)];
}

/**
 * The book pages a text sets ("Workbook trang 24-25 bài 1, 3", "WB p. 24, 26"), in order; empty when it names none. Exercises
 * belong to the page named before them, or to the first page when they come before any. Only the first 500 characters are read.
 */
export function workSetIn(text: string): SetPage[] {
  const f = foldVi(text.slice(0, 500));
  const groups = [...f.matchAll(PAGE_RE)].map((m) => ({ at: m.index, pages: listOf(m[1] ?? "").map(Number).filter((p) => p >= 1), exercises: [] as string[] }));
  if (groups.length === 0) return [];
  for (const m of f.matchAll(EXERCISE_RE)) (groups.filter((g) => g.at < m.index).at(-1) ?? groups[0])?.exercises.push(...listOf(m[1] ?? ""));
  const out = new Map<number, string[]>();
  for (const g of groups) for (const p of g.pages) out.set(p, [...(out.get(p) ?? []), ...g.exercises]);
  return [...out].sort(([a], [b]) => a - b).map(([page, ex]) => ({ page, ...(ex.length > 0 ? { exercises: [...new Set(ex)] } : {}) }));
}

/**
 * The Workbook pages a homework line sets, when it may name other books too ("SGK trang 12, Workbook trang 40 bài 1-3"): what
 * stands after the word Workbook, up to the next book or kind of work. A line without that word is read as a whole.
 */
export function workbookSetIn(text: string): SetPage[] {
  const f = foldVi(text.slice(0, 1000));
  const m = /\b(?:workbook|wb|sach bai tap)\b/u.exec(f);
  if (!m) return workSetIn(f);
  const other = /\b(?:sgk|sach giao khoa|student'?s? ?book|sb|shadowing|(?:ta)?k ?12|video|tom tat|vo ghi)\b/u;
  const rest = f.slice(m.index + m[0].length);
  const end = other.exec(rest)?.index ?? rest.length;
  const after = workSetIn(rest.slice(0, end));
  return after.length > 0 || other.test(f) ? after : workSetIn(f);
}

/** True when the text is about the Workbook ("workbook", "WB", "sách bài tập"). */
export const namesWorkbook = (text: string): boolean => /\b(?:workbook|wb|sach bai tap)\b/u.test(foldVi(text.slice(0, 1000)));
