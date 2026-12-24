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
/** One picture of a book as it is loaded: the numbers printed on it, the instructions of its exercises, and their answers. */
export type LibrarySheet = { pages: readonly number[]; tasks?: string; key?: readonly KeyItem[] };
/** A page students work on. */
export type QuestionPage = LibraryPage & { libraryId: string; bookId: string; idx: number; workbook: boolean };
/** `title`: of the book the answers were copied from. */
export type PrintedKey = { items: KeyItem[]; title: string };
/** Its exercises are the homework the keys are kept for, by page. */
export const isWorkbook = (title: string): boolean => /work ?book/iu.test(title);
/** Not a book students work in: kept only to look at. */
const isTeachers = (title: string): boolean => /teacher/iu.test(title);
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
      const about = db.prepare("INSERT INTO p_linglot_library_about (library_id, idx, tasks, answer_units_json) VALUES (?, ?, ?, '[]')");
      const key = db.prepare("INSERT INTO p_linglot_library_keys (library_id, idx, items_json, title, at) VALUES (?, ?, ?, ?, ?)");
      for (const [idx, s] of b.sheets.entries()) {
        sheet.run(id, idx, JSON.stringify(s.pages));
        for (const n of s.pages) page.run(id, n, idx);
        about.run(id, idx, s.tasks ?? "");
        key.run(id, idx, JSON.stringify(s.key ?? []), b.answersFrom ?? b.title, at);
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

  // --- its pages -------------------------------------------------------------------------------------------------------------------

  private forStudents(bookId: string | undefined): LibraryBook[] {
    return this.ready(bookId).filter((b) => !isTeachers(b.title));
  }

  /** Every numbered page of the volume, in order, with the instructions of its exercises. */
  private pagesOf(id: string): { page: number; idx: number; tasks: string }[] {
    return this.o.db
      .prepare("SELECT p.page, p.idx, a.tasks FROM p_linglot_library_pages p JOIN p_linglot_library_about a ON a.library_id = p.library_id AND a.idx = p.idx WHERE p.library_id = ? ORDER BY p.page")
      .all(id) as { page: number; idx: number; tasks: string }[];
  }

  private questionPage(b: LibraryBook, page: number, idx: number): QuestionPage {
    return { libraryId: b.id, bookId: b.bookId, title: b.title, page, path: this.sheetPath(b.id, idx), idx, workbook: isWorkbook(b.title) };
  }

  /** The pages students work on that go by these numbers. */
  questionPages(bookId: string | undefined, wanted: readonly number[]): QuestionPage[] {
    const find = this.o.db.prepare("SELECT idx FROM p_linglot_library_pages WHERE library_id = ? AND page = ?");
    const books = this.forStudents(bookId);
    return [...new Set(wanted)].flatMap((page) => books.flatMap((b) => (find.all(b.id, page) as { idx: number }[]).map((r) => this.questionPage(b, page, r.idx))));
  }

  /**
   * The pages with these exercises, the likeliest first, by the words of their instructions: a photo often leaves the page number out.
   * Exercises are often worded alike, so it is a guess to be looked at, never the answer.
   */
  pagesWithTasks(bookId: string | undefined, tasks: string): QuestionPage[] {
    const words = (s: string): Set<string> => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);
    const said = words(tasks);
    if (said.size < 5) return [];
    const hits = this.forStudents(bookId).flatMap((b) =>
      this.pagesOf(b.id).flatMap((p) => {
        const has = words(p.tasks);
        const share = [...said].filter((w) => has.has(w)).length / said.size;
        return share < 0.6 ? [] : [{ page: this.questionPage(b, p.page, p.idx), share }];
      }),
    );
    return hits.sort((x, y) => y.share - x.share).map((h) => h.page);
  }

  /**
   * The pages a piece of work may be from, the likeliest first, no more than `limit`. `seen`: the instructions read on each page of the work;
   * `named`: the page numbers on it or said with it; `near`: numbers to think of after those. Several books share a number and many pages
   * their wording, so where both agree comes first, and every page of the work has its turn.
   */
  likelyPages(bookId: string | undefined, work: { seen: readonly string[]; named: readonly number[]; near: readonly number[] }, limit: number): QuestionPage[] {
    const alike = work.seen.map((tasks) => this.pagesWithTasks(bookId, tasks));
    const inTurn = (lists: readonly QuestionPage[][]): QuestionPage[] => Array.from({ length: Math.max(0, ...lists.map((l) => l.length)) }, (_, i) => lists.flatMap((l) => l.slice(i, i + 1))).flat();
    const pages = [
      ...inTurn(alike.map((a) => a.filter((q) => work.named.includes(q.page)))),
      ...inTurn(alike.map((a) => a.slice(0, 1))),
      ...this.questionPages(bookId, work.named),
      ...inTurn(alike.map((a) => a.slice(1, 3))),
      ...this.questionPages(bookId, work.near),
    ];
    return [...new Map(pages.map((q) => [`${q.libraryId}|${q.idx}`, q])).values()].slice(0, limit);
  }

  /** Every numbered page of the book's workbook, with the instructions of its exercises and its picture. */
  workbookPages(bookId: string): { page: number; tasks: string; path: string }[] {
    return this.ready(bookId)
      .filter((b) => isWorkbook(b.title))
      .flatMap((b) => this.pagesOf(b.id).map((p) => ({ page: p.page, tasks: p.tasks, path: this.sheetPath(b.id, p.idx) })));
  }

  /** The answers of this page's exercises; undefined when no book prints any. */
  printedKey(q: Pick<QuestionPage, "libraryId" | "idx">): PrintedKey | undefined {
    const r = this.o.db.prepare("SELECT items_json, title FROM p_linglot_library_keys WHERE library_id = ? AND idx = ? AND items_json <> '[]'").get(q.libraryId, q.idx) as { items_json: string; title: string } | undefined;
    return r && { items: JSON.parse(r.items_json) as KeyItem[], title: r.title };
  }
}

const bookOf = (r: Row): LibraryBook => ({ id: r.id, bookId: r.book_id, title: r.title, sheets: r.sheets });
