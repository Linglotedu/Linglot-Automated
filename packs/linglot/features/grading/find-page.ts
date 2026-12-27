import { z } from "zod";
import type { Box } from "../../src/domain/scoring.js";
import { whichPage } from "../../src/grading/which-page.js";
import { cutOut, isTyped, PAGE_CALL, type Page } from "../../src/media/pages.js";
import { FEATURE_ID, type Ctx } from "./engine.js";
import { standing } from "./upright.js";

/**
 * Before the answers are read: which page of the class's workbook a photo shows. Offered every page of the book at once, the reader took the
 * wrong one, or none, whenever the page number was not on the photo. The page is told by the instructions printed on it (`whichPage`)
 * and, where those leave a doubt, by comparing it with the book's own pictures.
 */
const FIND_PROMPT = "page-find";
const SAME_PROMPT = "page-same";
/** The pages of the book a photo is compared with at most. */
const COMPARED = 8;

const findSchema = z.object({
  top: z.enum(["top", "right", "bottom", "left"]).default("top"),
  pages: z.array(z.object({ box_2d: z.array(z.number()).nullish(), printed: z.number().nullish(), tasks: z.array(z.string()).default([]) })).default([]),
});

/** `picture`: the page alone. `page`: which page of the workbook it is; undefined when it is none of them. */
type FoundPage = { picture: Page; page?: number };

/** Where a page lies on its photo; undefined when that is not said, or cannot be a page. */
function boxOf(box: readonly number[] | null | undefined): Box | undefined {
  const [top, left, bottom, right] = (box ?? []).map((v) => Math.min(1, Math.max(0, v / 1000)));
  if (top === undefined || left === undefined || bottom === undefined || right === undefined) return undefined;
  const b = { x: left, y: top, w: right - left, h: bottom - top };
  return b.w >= 0.25 && b.h >= 0.25 ? b : undefined;
}

/** The parts of the photo that are its pages. An open book whose halves are not told apart is cut in the middle. */
function partsOf(boxes: readonly (Box | undefined)[]): (Box | undefined)[] {
  const [a, b] = boxes;
  if (boxes.length < 2) return [a];
  return a !== undefined && b !== undefined && b.x + b.w / 2 - (a.x + a.w / 2) >= 0.25 ? [a, b] : [{ x: 0, y: 0, w: 0.5, h: 1 }, { x: 0.5, y: 0, w: 0.5, h: 1 }];
}

/** The one of these pages of the book that is the page on the picture. */
async function sameAs(ctx: Ctx, picture: Page, pages: readonly { page: number; path: string }[]): Promise<number | undefined> {
  if (pages.length === 0) return undefined;
  const list = pages.map((p, i) => `ảnh / picture ${i + 2}: trang / page ${p.page}`).join("; ");
  const got = await ctx.ai.classify(
    [...pages.map((p) => String(p.page)), "none"],
    { images: [picture.path, ...pages.map((p) => p.path)], system: `Ảnh 1 là bài của học sinh / picture 1 is the homework; ${list}.` },
    { tier: "look", feature: FEATURE_ID, prompt: SAME_PROMPT },
  );
  return pages.find((p) => String(p.page) === got.choice)?.page;
}

/**
 * The page on a photo, or both of an open book, cut out and with its number in the class's workbook. `likely`: the pages set for this work.
 * Undefined when that workbook is not kept, so nothing is known of its pages.
 */
export async function findPages(ctx: Ctx, photo: Page, bookId: string, likely: readonly number[]): Promise<FoundPage[] | undefined> {
  const book = ctx.pack.library.workbookPages(bookId);
  if (!book.some((p) => p.tasks !== "")) return undefined;
  const { page: sheet, got } = await standing(ctx, photo, (path) =>
    ctx.ai.extract(
      findSchema,
      { images: [path], system: "Ảnh bài tập của học sinh trong sách bài tập / a photo of a student's homework in a workbook." },
      { tier: "vision", feature: FEATURE_ID, prompt: FIND_PROMPT, effort: "low", ...PAGE_CALL },
    ),
  );
  const seen = got.pages.slice(0, isTyped(sheet) ? 1 : 2);
  if (seen.length === 0) return [{ picture: sheet }];
  const parts = partsOf(seen.map((s) => boxOf(s.box_2d)));
  const out: FoundPage[] = [];
  for (const [i, s] of seen.entries()) {
    const part = parts[i];
    // A page that fills its photo stays as it is, and so does one he drew himself.
    const picture = part === undefined || part.w * part.h > 0.85 || isTyped(sheet) ? sheet : await cutOut(sheet, part, seen.length === 1 ? "page" : `page${i + 1}`);
    const { sure, maybe } = whichPage(s, book);
    const near = [...new Set([...likely.slice(0, COMPARED - 5), ...maybe, ...likely])].slice(0, COMPARED);
    const page = sure ?? (await sameAs(ctx, picture, book.filter((b) => near.includes(b.page))));
    out.push({ picture, ...(page === undefined ? {} : { page }) });
  }
  return out;
}
