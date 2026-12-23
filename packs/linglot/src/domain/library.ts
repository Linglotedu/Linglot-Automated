import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { compactVi, type AttachmentRef, type Bi, type Clock, type Db } from "@linglot/core";
import type { KeyItem } from "./scoring.js";

/**
 * The centre's books, kept for good: each was sent once as a file, and every page of it is a picture in `dir`, found by the page number printed on it. `bookId` is the name the classes' books go by ("Prepare 5"), `title` the
 * one the file was given ("Workbook Prepare 5"): a workbook and a student's book are two entries of one book.
 */
export type LibraryBook = { id: string; bookId: string; title: string; by: string; threadId: string; file: AttachmentRef; state: "new" | "reading" | "ready" | "failed"; sheets: number };
export type LibraryPage = { title: string; page: number; path: string };
/** What one picture of a book is (`book-index.v1.md`). */
export type SheetAbout = { unit: string | null; shows: number | null; answers: "workbook" | "student" | null; answerUnits: string[]; tasks: string };
/** A page with questions: of a workbook or a student's book, or a student's book page a teacher's book shows (`shown`). */
export type QuestionPage = LibraryPage & { libraryId: string; bookId: string; idx: number; workbook: boolean; shown: boolean };
export type PrintedKey = { items: KeyItem[]; title: string };
type AboutRow = { idx: number; unit: string | null; shows: number | null; answers: SheetAbout["answers"]; answer_units_json: string; tasks: string };
/** "Unit 2", "2." and "2" are the same unit. */
const unitKey = (u: string): string => compactVi(u).replace(/^unit/u, "").replace(/[^\p{L}\p{N}]/gu, "");
/** A workbook's page needs at most the key pages its unit is spread over; a student's page is answered right beside it. */
const MAX_ANSWER_SHEETS = 4;
type Row = { id: string; book_id: string; title: string; by_id: string; thread_id: string; file_json: string; state: LibraryBook["state"]; sheets: number };

export class Library {
  constructor(private readonly o: { db: Db; clock: Pick<Clock, "now">; dir: string }) {}

  folderOf(id: string): string {
    return join(this.o.dir, id);
  }

  /** A file put on the dashboard's page, until it is read. */
  uploadPath(refId: string): string | undefined {
    const id = /^upload:([0-9a-f-]{36})$/u.exec(refId)?.[1];
    return id === undefined ? undefined : join(this.o.dir, "uploads", `${id}.pdf`);
  }

  add(b: { bookId: string; title: string; by: string; threadId: string; file: AttachmentRef }): LibraryBook {
    const id = randomUUID();
    this.o.db
      .prepare("INSERT INTO p_linglot_library (id, book_id, title, by_id, thread_id, file_json, state, at) VALUES (?, ?, ?, ?, ?, ?, 'new', ?)")
      .run(id, b.bookId, b.title, b.by, b.threadId, JSON.stringify(b.file), this.o.clock.now().toISOString());
    return this.get(id) as LibraryBook;
  }

  get(id: string): LibraryBook | undefined {
    const r = this.o.db.prepare("SELECT * FROM p_linglot_library WHERE id = ?").get(id) as Row | undefined;
    return r && bookOf(r);
  }

  /** Books still to be read, oldest first. */
  waiting(): LibraryBook[] {
    return (this.o.db.prepare("SELECT * FROM p_linglot_library WHERE state IN ('new', 'reading') ORDER BY at, rowid").all() as Row[]).map(bookOf);
  }

  /** The book made from this very file, when it is being read or kept. */
  ofFile(refId: string): LibraryBook | undefined {
    return [...this.waiting(), ...this.ready()].find((b) => b.file.refId === refId);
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

  setState(id: string, state: LibraryBook["state"]): void {
    this.o.db.prepare("UPDATE p_linglot_library SET state = ? WHERE id = ?").run(state, id);
  }

  fail(id: string, why: Bi): void {
    this.o.db.prepare("UPDATE p_linglot_library SET state = 'failed', note_json = ? WHERE id = ?").run(JSON.stringify(why), id);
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

  /** The pictures of the file, in order; their page numbers are read afterwards. */
  keepSheets(id: string, count: number): void {
    this.o.db.transaction(() => {
      this.o.db.prepare("DELETE FROM p_linglot_library_sheets WHERE library_id = ?").run(id);
      const put = this.o.db.prepare("INSERT INTO p_linglot_library_sheets (library_id, idx) VALUES (?, ?)");
      for (let i = 0; i < count; i++) put.run(id, i);
      this.o.db.prepare("UPDATE p_linglot_library SET sheets = ?, state = 'reading' WHERE id = ?").run(count, id);
    })();
  }

  sheetPath(id: string, idx: number): string {
    return join(this.folderOf(id), `${String(idx + 1).padStart(4, "0")}.jpg`);
  }

  unread(id: string): number[] {
    return (this.o.db.prepare("SELECT idx FROM p_linglot_library_sheets WHERE library_id = ? AND numbers_json IS NULL ORDER BY idx").all(id) as { idx: number }[]).map((r) => r.idx);
  }

  readNumbers(id: string, idx: number, numbers: readonly number[]): void {
    this.o.db.prepare("UPDATE p_linglot_library_sheets SET numbers_json = ? WHERE library_id = ? AND idx = ?").run(JSON.stringify(numbers), id, idx);
  }

  /** Every number is read: the pages are settled and the book can be used, in place of an earlier copy with the same title (`replaced`, whose folders are to go). */
  finish(id: string): { pages: number[]; replaced: string[] } {
    const b = this.get(id);
    if (b === undefined) return { pages: [], replaced: [] };
    const replaced = this.ready(b.bookId).filter((old) => old.id !== id && compactVi(old.title) === compactVi(b.title)).map((old) => old.id);
    const read = (this.o.db.prepare("SELECT numbers_json AS n FROM p_linglot_library_sheets WHERE library_id = ? ORDER BY idx").all(id) as { n: string | null }[]).map((r) => JSON.parse(r.n ?? "[]") as number[]);
    const pages = numberPages(read);
    if (pages.size === 0) {
      this.setState(id, "failed");
      return { pages: [], replaced: [] };
    }
    this.o.db.transaction(() => {
      const put = this.o.db.prepare("INSERT OR REPLACE INTO p_linglot_library_pages (library_id, page, idx) VALUES (?, ?, ?)");
      for (const [page, idx] of pages) put.run(id, page, idx);
      for (const old of replaced) this.remove(old);
      this.setState(id, "ready");
    })();
    return { pages: [...pages.keys()].sort((x, y) => x - y), replaced };
  }

  // --- the answers a book prints ---------------------------------------------------------------------------------------------------

  /** The pictures of the book nobody looked at yet to say what they are. */
  unlooked(id: string): number[] {
    return (this.o.db.prepare("SELECT s.idx FROM p_linglot_library_sheets s LEFT JOIN p_linglot_library_about a ON a.library_id = s.library_id AND a.idx = s.idx WHERE s.library_id = ? AND a.idx IS NULL ORDER BY s.idx").all(id) as { idx: number }[]).map((r) => r.idx);
  }

  /** Every kept picture of this book (all its volumes) is known for what it is. */
  looked(bookId: string): boolean {
    return this.ready(bookId).every((b) => this.unlooked(b.id).length === 0);
  }

  say(id: string, idx: number, a: SheetAbout): void {
    this.o.db.prepare("INSERT OR REPLACE INTO p_linglot_library_about (library_id, idx, unit, shows, answers, tasks, answer_units_json) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, idx, a.unit, a.shows, a.answers, a.tasks, JSON.stringify(a.answerUnits));
  }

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
        return [{ libraryId: b.id, bookId: b.bookId, title: b.title, page, path: this.sheetPath(b.id, idx), idx, workbook: !teacher && /work ?book/iu.test(b.title), shown: teacher }];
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

  /** Another volume is known now: a page whose answers were not found is looked for again. */
  forgetNotFound(bookId: string): void {
    for (const b of this.ready(bookId)) this.o.db.prepare("DELETE FROM p_linglot_library_keys WHERE library_id = ? AND items_json = '[]'").run(b.id);
  }

  /** These pages in the book (in every book kept, when it is not known which), in the order asked for. */
  pages(bookId: string | undefined, wanted: readonly number[]): LibraryPage[] {
    const find = this.o.db.prepare("SELECT idx FROM p_linglot_library_pages WHERE library_id = ? AND page = ?");
    const books = this.ready(bookId);
    return [...new Set(wanted)].flatMap((page) =>
      books.flatMap((b) => {
        const r = find.get(b.id, page) as { idx: number } | undefined;
        return r === undefined ? [] : [{ title: b.title, page, path: this.sheetPath(b.id, r.idx) }];
      }),
    );
  }
}

const bookOf = (r: Row): LibraryBook => ({ id: r.id, bookId: r.book_id, title: r.title, by: r.by_id, threadId: r.thread_id, file: JSON.parse(r.file_json) as AttachmentRef, state: r.state, sheets: r.sheets });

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

/**
 * Which picture each page is on, from the numbers read off the pictures (`read[i]`, two for an open book). Numbers go up by the
 * same step from picture to picture, so one that its neighbours do not bear out is a slip and is dropped, and a picture without a
 * number gets the one that fits between its neighbours. Pages may be missing or blank anywhere in the file.
 */
export function numberPages(read: readonly (readonly number[])[]): Map<number, number> {
  const withNumbers = read.filter((n) => n.length > 0);
  const step = withNumbers.length > 0 && withNumbers.filter((n) => n.length >= 2).length * 2 > withNumbers.length ? 2 : 1;
  // How far the number is ahead of the picture: the same all through, until a page is missing.
  const ahead = read.map((n, i) => {
    const first = n[0];
    return first === undefined ? undefined : first - step * i;
  });
  const sure = ahead.map((a, i) => (a !== undefined && (withNumbers.length === 1 || [1, 2, 3].some((d) => ahead[i - d] === a || ahead[i + d] === a)) ? a : undefined));
  const out = new Map<number, number>();
  for (const [i] of read.entries()) {
    const before = sure.slice(0, i).findLast((a) => a !== undefined);
    const after = sure.slice(i + 1).find((a) => a !== undefined);
    const a = sure[i] ?? (before === undefined || after === undefined ? (before ?? after) : before === after ? before : undefined);
    if (a === undefined) continue;
    for (let k = 0; k < step; k++) {
      const page = a + step * i + k;
      if (page >= 1 && (!out.has(page) || sure[i] !== undefined)) out.set(page, i);
    }
  }
  return out;
}
