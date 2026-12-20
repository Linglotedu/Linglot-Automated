import { readdir, readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { z } from "zod";
import type { AiClient } from "@linglot/core";
import { type EvalGate, evalPasses, type EvalResult } from "../../src/domain/accuracy.js";
import { matchesKey, scoreItems, type Graded, type KeyItem } from "../../src/domain/scoring.js";
import { isPage, pagesOf } from "../../src/media/pages.js";
import { answersOf, answersPageSchema, EXTRACT_PROMPT, extractSystem, FEATURE_ID } from "./engine.js";
import { askJudge } from "./judge.js";

/**
 * The eval set (D-5; Phase 3 plan, Task 9): pages the GV already graded by hand, each in its own folder with one photo (or
 * PDF, first page) and a `truth.json` of the GV's marks. Each page is graded the way the bot grades (the photo made a page,
 * read by the vision tier with the page's key as the only option, scored in code) and compared with the GV's marks, per
 * level. The result is numbers only; no photo, name or answer is logged or kept.
 */

const zVerdict = z.enum(["right", "wrong", "excluded"]);

/**
 * `truth.json`: the level, the book page, and each item with its accepted answers (the key; `open` when they are only samples)
 * and the teacher's verdict.
 */
export const truthSchema = z.object({
  level: z.enum(["A2", "B1", "B2", "C1", "IELTS"]),
  page: z.number().int().min(1).max(2000),
  items: z
    .array(
      z.object({
        exercise: z.string().min(1).max(20),
        item: z.string().min(1).max(20),
        answers: z.array(z.string().min(1).max(200)).min(1).max(10),
        verdict: zVerdict,
        open: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(200),
});
export type Truth = z.infer<typeof truthSchema>;

/** One page's outcome. `problem` when it could not be graded (the page is then not counted). */
export type EvalPage = {
  index: number;
  level?: string;
  /** Items the bot marked right or wrong (where the GV marked right or wrong too), those that matched, and unsure ones. */
  items: number;
  itemsAgreed: number;
  unsure: number;
  problem?: string;
};

const PHOTO_TYPES: Record<string, string> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".heic": "image/heic", ".pdf": "application/pdf" };

/** Every folder under `root` (itself included) holding a `truth.json`, in name order. */
export async function pageFolders(root: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    if (entries.some((e) => e.isFile() && e.name === "truth.json")) out.push(dir);
    for (const e of entries) if (e.isDirectory()) await walk(join(dir, e.name));
  };
  await walk(root);
  return out;
}

export type EvalDeps = {
  ai: AiClient;
  /** A scratch folder for the normalised pages (the AI reads images only from inside its media folder). */
  workDir: string;
  /** Settings `grading.unsureBelow` and `grading.strictSpelling`. */
  unsureBelow: number;
  strictSpelling: boolean;
};

/** Grades one page folder and compares with its truth. Throws only when the month's AI budget stops the eval. */
export async function evalPage(dir: string, index: number, d: EvalDeps): Promise<EvalPage> {
  const fail = (problem: string, level?: string): EvalPage => ({ index, ...(level !== undefined ? { level } : {}), items: 0, itemsAgreed: 0, unsure: 0, problem });
  let truth: Truth;
  try {
    const parsed = truthSchema.safeParse(JSON.parse(await readFile(join(dir, "truth.json"), "utf8")));
    if (!parsed.success) return fail("truth.json không đúng mẫu / truth.json does not match the format");
    truth = parsed.data;
  } catch {
    return fail("truth.json không đọc được / truth.json cannot be read");
  }
  const photo = (await readdir(dir)).sort().find((n) => PHOTO_TYPES[extname(n).toLowerCase()] !== undefined);
  if (photo === undefined) return fail("không có ảnh hay PDF / no photo or PDF", truth.level);
  const [page] = await pagesOf([{ path: join(dir, photo), mime: PHOTO_TYPES[extname(photo).toLowerCase()] as string }], { outDir: join(d.workDir, `p${index}`), maxPdfPages: 1 });
  if (page === undefined || !isPage(page)) return fail(`ảnh không dùng được / the photo cannot be used (${page !== undefined && !isPage(page) ? page.error.code : "none"})`, truth.level);
  const key: { items: KeyItem[] } = {
    items: truth.items.map((i): KeyItem => ({ exercise: i.exercise, item: i.item, answers: i.answers, ...(i.verdict === "excluded" ? { excluded: true } : {}), ...(i.open === true ? { open: true } : {}) })),
  };
  let read;
  try {
    read = await d.ai.extract(answersPageSchema, { images: [page.path], system: extractSystem([{ page: truth.page, key }]) }, { tier: "vision", feature: FEATURE_ID, prompt: EXTRACT_PROMPT });
  } catch (err) {
    if (err instanceof Error && err.name === "AiBudgetError") throw err;
    return fail(`AI không đọc được trang / the AI did not read the page (${err instanceof Error ? err.name : "error"})`, truth.level);
  }
  const answers = answersOf(read);
  // Open questions are read for meaning as in real marking: only a sure answer that is none of the samples.
  const open = key.items.flatMap((k) =>
    k.open !== true ? [] : answers.filter((a) => a.exercise === k.exercise && a.item === k.item && a.confidence >= d.unsureBelow && a.answer.trim() !== "" && !matchesKey(a.answer, k.answers, d)).map((a) => ({ a, samples: k.answers })),
  );
  let said: Awaited<ReturnType<typeof askJudge>> = [];
  if (open.length > 0) {
    try {
      said = await askJudge(d.ai, open.map((x) => ({ samples: x.samples, answer: x.a.answer })));
    } catch (err) {
      if (err instanceof Error && err.name === "AiBudgetError") throw err;
    }
  }
  const judge = (i: { exercise: string; item: string }): "right" | "wrong" | undefined => {
    const v = said[open.findIndex((x) => x.a.exercise === i.exercise && x.a.item === i.item)];
    return v === "unsure" ? undefined : v;
  };
  const graded = scoreItems(key, answers, { strictSpelling: d.strictSpelling, unsureBelow: d.unsureBelow, judge });
  const gv = new Map(truth.items.map((i) => [`${i.exercise}\u0000${i.item}`, i.verdict]));
  const counted = graded.items.filter((g: Graded) => (g.verdict === "right" || g.verdict === "wrong") && gv.get(`${g.exercise}\u0000${g.item}`) !== "excluded");
  return {
    index,
    level: truth.level,
    items: counted.length,
    itemsAgreed: counted.filter((g) => gv.get(`${g.exercise}\u0000${g.item}`) === g.verdict).length,
    unsure: graded.items.filter((g) => g.verdict === "unsure").length,
  };
}

/** The pages' results summed per level (pure). Pages with a problem are not counted. */
export function evalResultsOf(pages: readonly EvalPage[], runAt: Date): EvalResult[] {
  const levels = new Map<string, EvalResult>();
  for (const p of pages) {
    if (p.problem !== undefined || p.level === undefined) continue;
    const r = levels.get(p.level) ?? { level: p.level, pages: 0, items: 0, itemsAgreed: 0, runAt };
    r.pages++;
    r.items += p.items;
    r.itemsAgreed += p.itemsAgreed;
    levels.set(p.level, r);
  }
  return [...levels.values()].sort((a, b) => a.level.localeCompare(b.level));
}

const pct = (a: number, b: number): string => (b === 0 ? "—" : `${((100 * a) / b).toFixed(1)} %`);

/** What the command prints for a level: pages, items agreed, and whether the gate passes. */
export function evalLine(r: EvalResult, gate: EvalGate): string {
  const pass = evalPasses(r, gate) ? "ĐẠT / PASSED" : `CHƯA ĐẠT / NOT PASSED (cần ≥ ${(gate.evalItems * 100).toFixed(0)} % câu trên ≥ ${gate.evalPages} trang / needs ≥ ${(gate.evalItems * 100).toFixed(0)} % of items on ≥ ${gate.evalPages} pages)`;
  return `${r.level}: ${r.pages} trang / pages; câu khớp / items agreed ${r.itemsAgreed}/${r.items} (${pct(r.itemsAgreed, r.items)}); ${pass}`;
}

/**
 * Runs the whole eval set under `folder`: every page folder in name order, then the per-level results. Stops early (with
 * what was graded so far) when the month's AI budget for grading runs out.
 */
export async function runGradingEval(folder: string, d: EvalDeps, runAt: Date): Promise<{ pages: EvalPage[]; results: EvalResult[]; stoppedByBudget: boolean }> {
  const pages: EvalPage[] = [];
  let stoppedByBudget = false;
  for (const [i, dir] of (await pageFolders(folder)).entries()) {
    try {
      pages.push(await evalPage(dir, i + 1, d));
    } catch (err) {
      if (err instanceof Error && err.name === "AiBudgetError") {
        stoppedByBudget = true;
        break;
      }
      throw err;
    }
  }
  return { pages, results: evalResultsOf(pages, runAt), stoppedByBudget };
}
