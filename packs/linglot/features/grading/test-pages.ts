import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { z } from "zod";
import { KEPT_MEDIA } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { keyOf, labelKey, type Ctx } from "./engine.js";
import type { GradingSettings } from "./settings.js";

/**
 * Real handwriting to try another model or a changed prompt on: two days after a marked page went back to its student, and once more before
 * it is deleted, a copy of it is kept with the key and the marks as they stand by then, a teacher's among them. No name, class, group or date
 * goes along, and the folder's name says nothing; what a child wrote on the page itself stays on it. The pages never leave the machine but
 * for the models they are tried on.
 */
const FOLDER = "test-pages";
const DAY = 86_400_000;
/** By then a teacher who saw a mistake has said so. What was not taken in the days after it is taken before it is deleted. */
const [SETTLED_MS, TAKEN_MS] = [2 * DAY, 7 * DAY];

/** What is written beside the picture: the level, the book page, and each item with its accepted answers (`open`: only samples) and its verdict. */
export const truthSchema = z.object({
  level: z.enum(["A2", "B1", "B2", "C1", "IELTS"]),
  page: z.number().int().min(1).max(2000),
  items: z
    .array(
      z.object({
        exercise: z.string().min(1).max(20),
        item: z.string().min(1).max(20),
        answers: z.array(z.string().min(1).max(200)).min(1).max(10),
        verdict: z.enum(["right", "wrong", "excluded"]),
        open: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(200),
});
type Truth = z.infer<typeof truthSchema>;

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

/** Keeps a copy of a page. One that cannot be kept stops nothing. */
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

/** The pages of the pieces that went back two days ago. */
export async function keepReturned(ctx: Ctx): Promise<void> {
  const ago = (ms: number): string => new Date(ctx.clock.now().getTime() - ms).toISOString();
  const pages = ctx.db
    .prepare(
      `SELECT p.submission_id AS id, p.path FROM f_grading_pages p JOIN p_linglot_gradings g ON g.submission_id = p.submission_id
       WHERE g.state = 'returned' AND g.returned_at > ? AND g.returned_at <= ? AND p.removed_at IS NULL AND p.path IS NOT NULL`,
    )
    .all(ago(TAKEN_MS), ago(SETTLED_MS)) as { id: string; path: string }[];
  for (const p of pages) if (!existsSync(join(placeOf(p.path), nameOf(p.path)))) await keepForTests(ctx, p.id, p.path);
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
