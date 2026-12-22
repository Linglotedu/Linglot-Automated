import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { compactVi, type AttachmentRef, type Bi, type Clock, type Db } from "@linglot/core";

/**
 * The centre's books, kept for good: each was sent once as a file, and every page of it is a picture in `dir`, found by the page number printed on it. `bookId` is the name the classes' books go by ("Prepare 5"), `title` the
 * one the file was given ("Workbook Prepare 5"): a workbook and a student's book are two entries of one book.
 */
export type LibraryBook = { id: string; bookId: string; title: string; by: string; threadId: string; file: AttachmentRef; state: "new" | "reading" | "ready" | "failed"; sheets: number };
export type LibraryPage = { title: string; page: number; path: string };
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
      for (const table of ["p_linglot_library_pages", "p_linglot_library_sheets"]) this.o.db.prepare(`DELETE FROM ${table} WHERE library_id = ?`).run(id);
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
