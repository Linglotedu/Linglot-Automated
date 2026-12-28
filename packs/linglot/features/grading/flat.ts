import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { msgOf } from "../../src/common.js";
import { drawFlat, lay, shotOf, type Around, type Laid, type Shot } from "../../src/media/flatten.js";
import { isTyped, type Page } from "../../src/media/pages.js";
import type { Ctx } from "./engine.js";

/**
 * The page of the workbook a photo shows, pulled flat (`src/media/flatten.ts`): however crooked, turned or dark the photo is, it is read and
 * marked as the straight page. Which page it is comes out by itself, from the print and with no AI.
 */
export type BookPage = { page: number; path: string };
/** `at`: the page of the book, as it was given to be looked for. */
export type FlatPage<P extends BookPage = BookPage> = { picture: Page; at: P };
export type Flattener<P extends BookPage = BookPage> = (among: readonly P[]) => Promise<FlatPage<P>[]>;

/** Of an open book the page beside counts when this much of it is on the photo, or when the photo shows about as much of both. */
const MOSTLY = 0.6;
const ALIKE = 0.5;

/** The paper goes on beyond the book's picture, on the outer side most: the right of a page with an odd number. */
const aroundOf = (page: number): Around => ({ left: page % 2 === 1 ? 0.02 : 0.1, right: page % 2 === 1 ? 0.1 : 0.02, top: 0.03, bottom: 0.03 });

/** A page that was pulled flat: it is the right way up. */
export const isFlat = (page: Pick<Page, "path">): boolean => /-flat\d+\.jpg$/u.test(page.path);

/** The photo as it was sent, while it is still there: the opened sheet is a smaller copy of it, named after it. */
function sentAs(page: Page): string {
  const name = /^(.+)-[0-9a-f]{8}\.jpg$/u.exec(basename(page.path))?.[1];
  const beside = dirname(dirname(page.path));
  return (name === undefined ? [] : [".jpg", ".png", ".webp"].map((ext) => join(beside, `${name}${ext}`))).find((f) => existsSync(f)) ?? page.path;
}

/** The other page of an open book. */
export const facing = (page: number): number => (page % 2 === 0 ? page + 1 : page - 1);

/**
 * Looks for pages of the book on one photo, as often as there are pages to think of; each time it answers with those that are on it, flat and in
 * the book's order: none, one, or the two of an open book. A photo that cannot be worked on has none, and is read as it is.
 */
export function flattener<P extends BookPage>(ctx: Pick<Ctx, "log">, photo: Page): Flattener<P> {
  let shot: Promise<Shot> | undefined;
  const looked = new Map<string, Laid | undefined>();
  return async (among) => {
    if (among.length === 0 || isTyped(photo) || isFlat(photo)) return [];
    try {
      const at = await (shot ??= shotOf(sentAs(photo)));
      const on: { of: P; laid: Laid }[] = [];
      for (const of of among) {
        if (!looked.has(of.path)) looked.set(of.path, await lay(at, of.path));
        const laid = looked.get(of.path);
        if (laid !== undefined) on.push({ of, laid });
      }
      const [first, ...more] = on.sort((a, b) => b.laid.covers - a.laid.covers);
      if (first === undefined) return [];
      const beside = ({ of }: { of: P }): boolean => of.page === facing(first.of.page) && dirname(of.path) === dirname(first.of.path);
      const second = more.find((m) => beside(m) && (m.laid.share >= MOSTLY || m.laid.covers >= ALIKE * first.laid.covers));
      const out: FlatPage<P>[] = [];
      for (const { of, laid } of [first, ...(second === undefined ? [] : [second])].sort((a, b) => a.of.page - b.of.page)) {
        const path = photo.path.replace(/\.\w+$/u, `-flat${of.page}.jpg`);
        out.push({ at: of, picture: { ...photo, path, ...(await drawFlat(at, laid, aroundOf(of.page), path)) } });
      }
      return out;
    } catch (err) {
      ctx.log.warn({ err: msgOf(err) }, "a photo could not be pulled flat; it is read as it was sent");
      return [];
    }
  };
}

const LATELY_DAYS = 21;
const LATELY = 6;
/** The pages this class handed in lately, the newest first, each with the page beside it: a week's homework is the same few pages for everybody. */
export function pagesLately(ctx: Ctx, classId: string, bookId: string): number[] {
  const since = new Date(ctx.clock.now().getTime() - LATELY_DAYS * 86_400_000).toISOString();
  const rows = ctx.db
    .prepare("SELECT p.found_json FROM f_grading_pages p JOIN f_grading_queue q ON q.submission_id = p.submission_id WHERE q.class_id = ? AND p.created_at >= ? AND p.found_json IS NOT NULL ORDER BY p.created_at DESC")
    .all(classId, since) as { found_json: string }[];
  const found = rows.flatMap((r) => {
    const f = JSON.parse(r.found_json) as { book: string; page: number | null };
    return f.book === bookId && f.page !== null ? [f.page] : [];
  });
  return [...new Set([...new Set(found)].slice(0, LATELY).flatMap((p) => [p, facing(p)]))];
}
