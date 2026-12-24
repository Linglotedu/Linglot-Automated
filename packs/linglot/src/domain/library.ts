import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { compactVi, type Clock, type Db } from "@linglot/core";
import type { KeyItem } from "./scoring.js";

/**
 * The centre's books, kept for good: each was prepared by hand and loaded whole (`prepared-book.ts`), and every page of it is a picture
 * in `dir`, found by the page number printed on it. `bookId` is the name the classes' books go by ("Prepare 5"), `title` the
 * one of this volume ("Workbook Prepare 5"): a workbook and a student's book are two entries of one book.
 */
export type LibraryBook = { id: string; bookId: string; title: string; sheets: number };
export type LibraryPage = { title: string; page: number; path: string };
/** What one picture of a book is. */
export type SheetAbout = { unit: string | null; shows: number | null; answers: "workbook" | "student" | null; answerUnits: string[]; tasks: string };
/** One picture of a book as it is loaded: the numbers printed on it, what it is, and the answers of its exercises (none: `[]`; left out: not looked for yet). */
export type LibrarySheet = Partial<SheetAbout> & { pages: readonly number[]; key?: readonly KeyItem[] };
/** A page with questions: of a workbook or a student's book, or a student's book page a teacher's book shows (`shown`). */
export type QuestionPage = LibraryPage & { libraryId: string; bookId: string; idx: number; workbook: boolean; shown: boolean };
export type PrintedKey = { items: KeyItem[]; title: string };
type AboutRow = { idx: number; unit: string | null; shows: number | null; answers: SheetAbout["answers"]; answer_units_json: string; tasks: string };
/** "Unit 2", "2." and "2" are the same unit. */
const unitKey = (u: string): string => compactVi(u).replace(/^unit/u, "").replace(/[^\p{L}\p{N}]/gu, "");
/** Its exercises are the homework the keys are kept for, by page. */
export const isWorkbook = (title: string): boolean => /work ?book/iu.test(title);
/** A workbook's page needs at most the key pages its unit is spread over; a student's page is answered right beside it. */
const MAX_ANSWER_SHEETS = 4;
type Row = { id: string; book_id: string; title: string; sheets: number };

export class Library {
  constructor(private readonly o: { db: Db; clock: Pick<Clock, "now">; dir: string }) {}

  folderOf(id: string): string {
    return join(this.o.dir, id);
  }

  get(id: string): LibraryBook | undefined {
    const r = this.o.db.prepare("SELECT * FROM p_linglot_library WHERE id = ?").get(id) as Row | undefined;
    return r && bookOf(r);
  }

  /** How many printed pages of the book can be opened. */
  pageCount(id: string): number {
    return (this.o.db.prepare("SELECT COUNT(*) AS n FROM p_linglot_library_pages WHERE library_id = ?").get(id) as { n: number }).n;
  }

  /** Books that can be opened; `bookId`: of that book only. */
  ready(bookId?: string): LibraryBook[] {
    const all = (this.o.db.prepare("SELECT * FROM p_linglot_library WHERE state = 'ready' ORDER BY title").all() as Row[]).map(bookOf);
    return bookId === undefined ? all : all.filter((b) => compactVi(b.bookId) === compactVi(bookId));
  }

  /** The id this volume is kept under, or a new one: loading it again takes the place of the copy that is there. */
  idFor(bookId: string, title: string): string {
    return this.ready(bookId).find((b) => compactVi(b.title) === compactVi(title))?.id ?? randomUUID();
  }

  /** The whole volume in one go, in place of what was kept under this id. `answersFrom`: the book its answers were copied from. */
  put(id: string, b: { bookId: string; title: string; by: string; answersFrom?: string; sheets: readonly LibrarySheet[] }): void {
    const { db } = this.o;
    const at = this.o.clock.now().toISOString();
    db.transaction(() => {
      this.remove(id);
      db.prepare("INSERT INTO p_linglot_library (id, book_id, title, by_id, thread_id, file_json, state, sheets, at) VALUES (?, ?, ?, ?, '', '{}', 'ready', ?, ?)").run(id, b.bookId, b.title, b.by, b.sheets.length, at);
      const sheet = db.prepare("INSERT INTO p_linglot_library_sheets (library_id, idx, numbers_json) VALUES (?, ?, ?)");
      const page = db.prepare("INSERT INTO p_linglot_library_pages (library_id, page, idx) VALUES (?, ?, ?)");
      const about = db.prepare("INSERT INTO p_linglot_library_about (library_id, idx, unit, shows, answers, tasks, answer_units_json) VALUES (?, ?, ?, ?, ?, ?, ?)");
      for (const [idx, s] of b.sheets.entries()) {
        sheet.run(id, idx, JSON.stringify(s.pages));
        for (const n of s.pages) page.run(id, n, idx);
        about.run(id, idx, s.unit ?? null, s.shows ?? null, s.answers ?? null, s.tasks ?? "", JSON.stringify(s.answerUnits ?? []));
        if (s.key !== undefined) this.keepPrintedKey({ libraryId: id, idx }, { items: [...s.key], title: b.answersFrom ?? b.title });
      }
    })();
  }

  rename(id: string, title: string): void {
    this.o.db.prepare("UPDATE p_linglot_library SET title = ? WHERE id = ?").run(title, id);
  }

  /** Forgets the book; its folder is the caller's to delete. */
  remove(id: string): void {
    this.o.db.transaction(() => {
      for (const table of ["p_linglot_library_pages", "p_linglot_library_sheets", "p_linglot_library_about", "p_linglot_library_keys"]) this.o.db.prepare(`DELETE FROM ${table} WHERE library_id = ?`).run(id);
      this.o.db.prepare("DELETE FROM p_linglot_library WHERE id = ?").run(id);
    })();
  }

  sheetPath(id: string, idx: number): string {
    return join(this.folderOf(id), `${String(idx + 1).padStart(4, "0")}.jpg`);
  }

  // --- the answers a book prints ---------------------------------------------------------------------------------------------------

  /** In the order of the file. A page that names no unit is of the unit before it, and a key goes on over the page. */
  private about(id: string): (SheetAbout & { idx: number })[] {
    let unit: string | null = null;
    let keyUnit: string | null = null;
    const rows = this.o.db.prepare("SELECT * FROM p_linglot_library_about WHERE library_id = ? ORDER BY idx").all(id) as AboutRow[];
    const number = new Map((this.o.db.prepare("SELECT page, idx FROM p_linglot_library_pages WHERE library_id = ?").all(id) as { page: number; idx: number }[]).map((r) => [r.idx, r.page]));
    const shown = shownPages(rows.map((r) => ({ shows: r.shows, own: number.get(r.idx) ?? null, exercises: r.answers === null && r.tasks !== "" })));
    return rows.map((r, at) => {
      unit = r.unit ?? unit;
      const own = JSON.parse(r.answer_units_json) as string[];
      const units = r.answers !== "workbook" ? [] : keyUnit === null ? own : [keyUnit, ...own];
      keyUnit = r.answers === "workbook" ? (own.at(-1) ?? keyUnit) : null;
      return { idx: r.idx, unit, shows: shown[at] ?? null, answers: r.answers, answerUnits: units, tasks: r.tasks };
    });
  }

  /** The pages with questions that go by these numbers. A teacher's book is asked for the student's pages it shows, never for its own numbers. */
  questionPages(bookId: string | undefined, wanted: readonly number[]): QuestionPage[] {
    const find = this.o.db.prepare("SELECT idx FROM p_linglot_library_pages WHERE library_id = ? AND page = ?");
    const books = this.ready(bookId).map((b) => {
      const about = this.about(b.id);
      return { b, about, teacher: about.some((a) => a.shows !== null) };
    });
    return [...new Set(wanted)].flatMap((page) =>
      books.flatMap(({ b, about, teacher }): QuestionPage[] => {
        const idx = teacher ? about.find((a) => a.shows === page)?.idx : (find.get(b.id, page) as { idx: number } | undefined)?.idx;
        if (idx === undefined || (!teacher && about.some((a) => a.idx === idx && a.answers !== null))) return [];
        return [{ libraryId: b.id, bookId: b.bookId, title: b.title, page, path: this.sheetPath(b.id, idx), idx, workbook: !teacher && isWorkbook(b.title), shown: teacher }];
      }),
    );
  }

  /**
   * The pages with these exercises, the likeliest first, by the words of their instructions: a photo often leaves the page number out.
   * Exercises are often worded alike, so it is a guess to be looked at, never the answer.
   */
  pagesWithTasks(bookId: string | undefined, tasks: string): QuestionPage[] {
    const words = (s: string): Set<string> => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);
    const said = words(tasks);
    if (said.size < 5) return [];
    const hits = this.ready(bookId).flatMap((b) => {
      const about = this.about(b.id);
      const teacher = about.some((a) => a.shows !== null);
      const page = this.o.db.prepare("SELECT page FROM p_linglot_library_pages WHERE library_id = ? AND idx = ?");
      return about.flatMap((a) => {
        const n = teacher ? a.shows : ((page.get(b.id, a.idx) as { page: number } | undefined)?.page ?? null);
        const has = words(a.tasks);
        const share = [...said].filter((w) => has.has(w)).length / said.size;
        return n === null || share < 0.6 ? [] : [{ n, id: b.id, share }];
      });
    });
    return hits.sort((x, y) => y.share - x.share).slice(0, 3).flatMap((h) => this.questionPages(bookId, [h.n]).filter((q) => q.libraryId === h.id));
  }

  /** Every numbered page of the book's workbook, with the instructions of its exercises and its picture. */
  workbookPages(bookId: string): { page: number; tasks: string; path: string }[] {
    const pages = this.o.db.prepare("SELECT p.page, p.idx, a.tasks FROM p_linglot_library_pages p JOIN p_linglot_library_about a ON a.library_id = p.library_id AND a.idx = p.idx WHERE p.library_id = ? ORDER BY p.page");
    return this.ready(bookId)
      .filter((b) => isWorkbook(b.title))
      .flatMap((b) => (pages.all(b.id) as { page: number; idx: number; tasks: string }[]).map((p) => ({ page: p.page, tasks: p.tasks, path: this.sheetPath(b.id, p.idx) })));
  }

  /** The pictures the answers to this page may be printed on, in any volume of its book. */
  answerSheets(q: QuestionPage): { title: string; path: string }[] {
    const out: { title: string; path: string; idx: number }[] = [];
    for (const b of this.ready(q.bookId)) {
      const about = this.about(b.id);
      const take = (list: readonly { idx: number }[]): void => void out.push(...list.map((a) => ({ title: b.title, path: this.sheetPath(b.id, a.idx), idx: a.idx })));
      if (q.workbook) {
        const unit = this.about(q.libraryId).find((a) => a.idx === q.idx)?.unit;
        if (unit != null) take(about.filter((a) => a.answers === "workbook" && a.answerUnits.some((u) => unitKey(u) === unitKey(unit))));
        continue;
      }
      const at = about.find((a) => a.shows === q.page)?.idx;
      if (at !== undefined) take(about.filter((a) => a.answers === "student" && Math.abs(a.idx - at) <= 2).sort((x, y) => Math.abs(x.idx - at) - Math.abs(y.idx - at)));
    }
    return out.slice(0, MAX_ANSWER_SHEETS).map(({ title, path }) => ({ title, path }));
  }

  printedKey(q: Pick<QuestionPage, "libraryId" | "idx">): PrintedKey | undefined {
    const r = this.o.db.prepare("SELECT items_json, title FROM p_linglot_library_keys WHERE library_id = ? AND idx = ?").get(q.libraryId, q.idx) as { items_json: string; title: string } | undefined;
    return r === undefined ? undefined : { items: JSON.parse(r.items_json) as KeyItem[], title: r.title };
  }

  keepPrintedKey(q: Pick<QuestionPage, "libraryId" | "idx">, k: PrintedKey): void {
    this.o.db.prepare("INSERT OR REPLACE INTO p_linglot_library_keys (library_id, idx, items_json, title, at) VALUES (?, ?, ?, ?, ?)").run(q.libraryId, q.idx, JSON.stringify(k.items), k.title, this.o.clock.now().toISOString());
  }
}

const bookOf = (r: Row): LibraryBook => ({ id: r.id, bookId: r.book_id, title: r.title, sheets: r.sheets });

/**
 * The student's page each picture of a teacher's book shows, put right by their order. `shows`: as read, now and then the book's `own`
 * number by mistake; `exercises`: it has exercises and no answers, so it may well show a page. Where as many such pictures as page
 * numbers are missing between two that are sure, they are those pages. Nothing for a book that shows no pages.
 */
export function shownPages(sheets: readonly { shows: number | null; own: number | null; exercises: boolean }[]): (number | null)[] {
  const read = sheets.map((s) => (s.shows === s.own ? null : s.shows));
  // A number out of order is a slip: it has to lie between those before and after it.
  const sure = read.map((n, i) => {
    if (n === null) return null;
    const before = read.slice(0, i).findLast((x) => x !== null);
    const after = read.slice(i + 1).find((x) => x !== null);
    return (before ?? 0) < n || n < (after ?? Infinity) ? n : null;
  });
  const out = [...sure];
  let last: number | undefined;
  for (const [i, n] of sure.entries()) {
    if (n === null) continue;
    if (last !== undefined) {
      const from = sure[last] as number;
      const gap = sheets.flatMap((s, k) => (k > (last as number) && k < i && s.exercises ? [k] : []));
      if (gap.length > 0 && gap.length === n - from - 1) gap.forEach((k, g) => (out[k] = from + 1 + g));
    }
    last = i;
  }
  return out;
}
