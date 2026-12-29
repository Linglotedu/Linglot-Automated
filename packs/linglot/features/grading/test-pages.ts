import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { KEPT_MEDIA } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { keyOf, labelKey, type Ctx } from "./engine.js";
import { truthSchema, type Truth } from "./eval.js";
import type { GradingSettings } from "./settings.js";

/**
 * Real handwriting to try another model or a changed prompt on (`grading-eval`): before a marked page is deleted a copy of it is kept, with the
 * key and the marks as they stand by then, a teacher's among them. No name, class, group or date goes along, and the folder's name says
 * nothing; what a child wrote on the page itself stays on it. The pages never leave the machine but for the models they are tried on.
 */
const FOLDER = "test-pages";

type Kept = Truth & {
  book: string;
  /** Nobody has gone through the marks yet: they are his own and a teacher's, not yet a truth to measure him by. */
  checked: boolean;
  items: (Truth["items"][number] & { read: string; by?: "teacher" })[];
};

/** Pages are made in `media/grading-pages`; what is kept for good is beside that folder. */
const placeOf = (page: string): string => join(dirname(dirname(page)), KEPT_MEDIA, FOLDER);
/** The same page has the same name, so that it is kept once; from the name nobody finds back to the page. */
const nameOf = (page: string): string => createHash("sha256").update(page).digest("hex").slice(0, 16);

/** What is written beside the picture; undefined for a page that says nothing about marking: not matched to a book page, or without a single mark. */
function truthOf(ctx: Ctx, submissionId: string, path: string): Kept | undefined {
  const g = ctx.pack.gradings.forSubmission(submissionId);
  if (g?.state !== "sent" && g?.state !== "returned") return undefined;
  const [page] = g.pages.filter((p) => p.path === path && p.page !== undefined).sort((a, b) => b.items.length - a.items.length);
  const book = ctx.pack.books.of(g.classId);
  const level = ctx.pack.classes.get(g.classId)?.level;
  if (page?.page === undefined || book === undefined || level === undefined) return undefined;
  const key = new Map(keyOf(ctx, book, page.page)?.items.map((k) => [labelKey(k), k]) ?? []);
  const items = page.items.flatMap((i): Kept["items"] => {
    const k = key.get(labelKey(i));
    const item = { exercise: i.exercise, item: i.item, answers: (k?.answers ?? []).slice(0, 10), verdict: i.verdict === "unsure" ? "excluded" as const : i.verdict, ...(k?.open === true ? { open: true } : {}) };
    return truthSchema.shape.items.safeParse([item]).success ? [{ ...item, read: i.answer, ...(i.by === undefined ? {} : { by: "teacher" as const }) }] : [];
  });
  return items.some((i) => i.verdict !== "excluded") ? { level, page: page.page, book, checked: false, items } : undefined;
}

/** Keeps a page that is about to be deleted. One that cannot be kept is deleted all the same. */
export async function keepForTests(ctx: Ctx, submissionId: string, path: string): Promise<void> {
  const { testPages } = ctx.settings.get<GradingSettings>();
  if (testPages === 0) return;
  try {
    const truth = truthOf(ctx, submissionId, path);
    if (truth === undefined) return;
    const dir = join(placeOf(path), nameOf(path));
    await mkdir(dir, { recursive: true });
    await copyFile(path, join(dir, `page${extname(path)}`));
    await writeFile(join(dir, "truth.json"), JSON.stringify(truth, null, 1));
  } catch (err) {
    ctx.log.warn({ err: msgOf(err) }, "a marked page not kept for tests");
  }
}

/** The newest stay, as many as are wanted: none when that is 0. */
export async function dropOldest(ctx: Ctx): Promise<void> {
  const page = ctx.db.prepare("SELECT path FROM f_grading_pages WHERE path IS NOT NULL LIMIT 1").get() as { path: string } | undefined;
  if (page === undefined) return;
  const [place, most] = [placeOf(page.path), ctx.settings.get<GradingSettings>().testPages];
  const names = await readdir(place).catch(() => []);
  if (names.length <= most) return;
  const all = await Promise.all(names.map(async (n) => ({ dir: join(place, n), at: (await stat(join(place, n))).mtimeMs })));
  for (const { dir } of all.sort((a, b) => b.at - a.at).slice(most)) await rm(dir, { recursive: true, force: true });
}
