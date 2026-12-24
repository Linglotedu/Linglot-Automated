import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { KEPT_MEDIA, type Clock, type Db } from "@linglot/core";
import { z } from "zod";
import { AnswerKeyStore, BY_BOOK } from "./keys.js";
import { isWorkbook, Library } from "./library.js";
import { normalizeLabel, type KeyItem } from "./scoring.js";

/**
 * A book prepared by hand: a folder with `book.json` (the schema below) and one picture per page of the file, in order (`0001.jpg`,
 * `0002.jpg`…, about 2000 px on the long side; a book already kept needs only those that change). A person fills in and checks
 * everything Vinh would otherwise have to read: the printed page numbers, what each page is and the answers of its exercises.
 * `bot.mjs load-book <folder>` puts it in the library, in one go and without the AI.
 */
export const BOOK_FILE = "book.json";

const text = (max: number): z.ZodString => z.string().trim().min(1).max(max);
const pageNumber = z.number().int().min(1).max(2000);
const volume = /work ?book|(?:student|teacher)(?:['’]?s)? ?book/iu;
const isTeachers = (title: string): boolean => /teacher/iu.test(title);

const zSheet = z.strictObject({
  /** The page number printed on the picture; two for an open book, none for a cover. */
  pages: z.array(pageNumber).max(2),
  /** The unit it belongs to; null: that of the page before. */
  unit: text(60).nullable(),
  /** In a teacher's book: the student's page this picture shows. */
  shows: pageNumber.nullable(),
  /** It prints answers: the workbook's (`answerUnits`: of which units) or those of the student's page beside it. */
  answers: z.enum(["workbook", "student"]).nullable(),
  answerUnits: z.array(text(60)).max(20),
  /** The instructions of its exercises, word for word, or the title of a page that is only a text: work without a page number is found by them. */
  tasks: z.string().max(4000),
  /** The answers of the exercises on this page. []: in a workbook nothing is to be filled in there, elsewhere no book prints them. `open`: they are samples. */
  key: z.array(z.strictObject({ exercise: text(40), item: text(20), answers: z.array(text(400)).min(1).max(12), open: z.literal(true).optional() })).max(300),
});

const preparedBookSchema = z
  .strictObject({
    /** The name the classes' books go by ("Prepare 5"), the same for every volume of it. */
    bookId: text(80),
    title: text(120).regex(volume, "the title must say Workbook, Student's Book or Teacher's Book"),
    /** The title of the book the answers were copied from; teachers are told it with every marked page. */
    answersFrom: text(120),
    sheets: z.array(zSheet).min(1).max(600),
  })
  .superRefine((b, c) => {
    const once = (values: readonly (number | string)[], what: string, path: (string | number)[]): void => {
      for (const v of new Set(values.filter((x, i) => values.indexOf(x) !== i))) c.addIssue({ code: "custom", path, message: `${what} ${v} is there twice` });
    };
    once(b.sheets.flatMap((s) => s.pages), "printed page", ["sheets"]);
    once(b.sheets.flatMap((s) => (s.shows === null ? [] : [s.shows])), "student's page", ["sheets"]);
    b.sheets.forEach((s, i) => {
      if (s.shows !== null && !isTeachers(b.title)) c.addIssue({ code: "custom", path: ["sheets", i, "shows"], message: "only a teacher's book shows student's pages" });
      once(s.key.map((k) => `${normalizeLabel(k.exercise)}/${normalizeLabel(k.item)}`), "item", ["sheets", i, "key"]);
    });
  });

/** `teachers`: pages whose key a teacher gave or corrected, which stays. */
export type LoadedBook = { title: string; replaced: boolean; sheets: number; pages: number; keys: number; teachers: number[] };

/** Loads a prepared book in place of the copy kept before. Nothing is written when the folder has a mistake (the error names each). */
export async function loadPreparedBook(folder: string, o: { db: Db; clock: Pick<Clock, "now">; dataDir: string }): Promise<LoadedBook> {
  const parsed = preparedBookSchema.safeParse(JSON.parse(await readFile(join(folder, BOOK_FILE), "utf8")));
  if (!parsed.success) throw new Error(`${BOOK_FILE}:\n${z.prettifyError(parsed.error)}`);
  const book = parsed.data;
  const library = new Library({ db: o.db, clock: o.clock, dir: join(o.dataDir, "media", KEPT_MEDIA, "books") });
  const id = library.idFor(book.bookId, book.title);
  const replaced = library.get(id) !== undefined;

  const pictures = book.sheets.map((_, i) => ({ to: library.sheetPath(id, i), from: join(folder, basename(library.sheetPath(id, i))) }));
  const missing = pictures.filter((p) => !existsSync(p.from) && !existsSync(p.to)).map((p) => basename(p.from));
  if (missing.length > 0) throw new Error(`no picture for ${missing.length} page(s): ${missing.slice(0, 20).join(", ")}`);
  await mkdir(library.folderOf(id), { recursive: true });
  for (const p of pictures) if (existsSync(p.from)) await copyFile(p.from, p.to);

  const sheets = book.sheets.map((s) => ({
    ...s,
    key: s.key.map((k): KeyItem => ({ exercise: normalizeLabel(k.exercise), item: normalizeLabel(k.item), answers: k.answers, ...(k.open ? { open: true } : {}) })),
  }));
  const keys = new AnswerKeyStore({ db: o.db, clock: o.clock, emit: () => undefined });
  const teachers = o.db.transaction(() => {
    library.put(id, { ...book, by: BY_BOOK, sheets });
    return isWorkbook(book.title) ? keys.fromBook(book.bookId, new Map(sheets.flatMap((s) => s.pages.map((page) => [page, s.key] as const)))) : [];
  })();
  return { title: book.title, replaced, sheets: sheets.length, pages: library.pageCount(id), keys: sheets.filter((s) => s.key.length > 0).length, teachers };
}
