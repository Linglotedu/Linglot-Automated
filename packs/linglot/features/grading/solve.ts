import { z } from "zod";
import type { Bi } from "@linglot/core";
import { distinctExercises, normalizeLabel, type KeyItem, type Lack } from "../../src/domain/scoring.js";
import type { Grading } from "../../src/domain/gradings.js";
import type { SolvedKey } from "../../src/domain/solved-keys.js";
import { FEATURE_ID, type Ctx } from "./engine.js";

/**
 * Solving an exercise nobody has the key of (`exercise-solve.v1.md`). The model only gives answers and says which it is sure of; an
 * unsure one, or one the page lacks something for, becomes an item that is always left to the teacher. Scores are counted in code.
 */
export const SOLVE_PROMPT = "exercise-solve";
/** A whole page of answers is longer, and takes longer, than an ordinary call. */
export const LONG_CALL = { maxTokens: 24_000, timeoutMs: 180_000 };
/** Solving, and judging whether an answer really is wrong, is where a hasty answer harms a student: here the model takes its time ("high" takes minutes and is no better). */
export const THINK_HARD = { effort: "medium" } as const;

const solvedSchema = z.object({
  pages: z
    .array(
      z.object({
        image: z.number().int().min(1),
        page: z.number().int().min(1).max(2000).nullable().optional(),
        cut: z.boolean().optional(),
        exercises: z
          .array(
            z.object({
              exercise: z.string().min(1).max(40),
              items: z
                .array(
                  z.object({
                    item: z.string().min(1).max(20),
                    answers: z.array(z.string().max(300)).max(12).default([]),
                    sure: z.boolean().default(false),
                    open: z.boolean().optional(),
                    lacks: z.enum(["text", "recording", "picture", "question"]).nullable().optional(),
                  }),
                )
                .max(80),
            }),
          )
          .max(40)
          .default([]),
      }),
    )
    .max(12),
});

/** What was solved on one picture (`image` counts from 1). */
export type SolvedPage = { image: number; page?: number; cut: boolean; items: KeyItem[] };

/** Solves the exercises on the pictures in one call. Throws what the AI client throws. */
export async function solvePictures(ctx: Ctx, images: string[], hint = ""): Promise<SolvedPage[]> {
  const out = await ctx.ai.extract(
    solvedSchema,
    { images, system: `Giải bài trong ${images.length} ảnh / solve the exercises on ${images.length} picture(s).${hint}` },
    { tier: "vision", feature: FEATURE_ID, prompt: SOLVE_PROMPT, ...LONG_CALL, ...THINK_HARD },
  );
  return out.pages.filter((p) => p.image <= images.length).map((p) => ({ image: p.image, ...(p.page != null ? { page: p.page } : {}), cut: p.cut === true, items: itemsOf(p.exercises) }));
}

function itemsOf(exercises: z.infer<typeof solvedSchema>["pages"][number]["exercises"]): KeyItem[] {
  const out = new Map<string, KeyItem>();
  for (const ex of distinctExercises(exercises)) {
    for (const it of ex.items) {
      const [exercise, item] = [normalizeLabel(ex.exercise), normalizeLabel(it.item)];
      const label = `${exercise}\u0000${item}`;
      if (exercise === "" || item === "" || out.has(label)) continue;
      const answers = [...new Set(it.answers.map((a) => a.normalize("NFC").trim()).filter((a) => a !== ""))];
      out.set(
        label,
        it.sure && it.lacks == null && answers.length > 0
          ? { exercise, item, answers, ...(it.open === true ? { open: true } : {}) }
          : { exercise, item, answers: [], unsure: true, ...(it.lacks != null ? { lacks: it.lacks } : {}) },
      );
    }
  }
  return [...out.values()];
}

/** The keys Vinh solved himself that this work was marked with, by page. */
export const solvedKeysOf = (ctx: Ctx, g: Pick<Grading, "keyVersions">): SolvedKey[] => g.keyVersions.flatMap((v) => ctx.pack.solved.get(v) ?? []).sort((a, b) => a.page - b.page);

/** Those whose answers the class's teachers have not been shown yet. */
export const untoldKeys = (ctx: Ctx, g: Pick<Grading, "keyVersions" | "classId">): SolvedKey[] => solvedKeysOf(ctx, g).filter((k) => !ctx.pack.solved.wasTold(g.classId, k.bookId, k.page));

/** "bài 1: 1 B, 2 A, 3 went; bài 2: 1 ?": his answers in short, for the teachers to look over. */
export function answersLine(keys: readonly SolvedKey[]): Bi {
  const one = (k: SolvedKey, lang: "vi" | "en"): string =>
    [...new Set(k.items.map((i) => i.exercise))]
      .map((ex) => `${lang === "vi" ? "bài" : "exercise"} ${ex}: ${k.items.filter((i) => i.exercise === ex && i.excluded !== true).map((i) => `${i.item} ${i.unsure === true ? "?" : (i.answers[0] ?? "?").slice(0, 60)}`).join(", ")}`)
      .join("; ");
  const all = (lang: "vi" | "en"): string => keys.map((k) => `${keys.length > 1 ? `${lang === "vi" ? "trang" : "page"} ${k.page} ` : ""}${one(k, lang)}`).join("; ");
  return { vi: all("vi"), en: all("en") };
}

/**
 * What a teacher's correction of one student's item says about a key Vinh solved himself: the answer they gave, the student's answer they
 * count as right, or an answer of his they call wrong. True when the key changed. A teacher's own key is never touched here.
 */
export function learnFrom(ctx: Ctx, g: Grading, op: { page?: number | undefined; exercise: string; item: string; verdict: string; key?: string | undefined }, by: string): boolean {
  const key = solvedKeysOf(ctx, g).find((k) => k.page === op.page);
  if (key === undefined || ctx.pack.keys.forPage(key.bookId, key.page) !== undefined) return false;
  const same = (i: { exercise: string; item: string }): boolean => normalizeLabel(i.exercise) === normalizeLabel(op.exercise) && normalizeLabel(i.item) === normalizeLabel(op.item);
  const was = g.pages.find((p) => p.page === op.page)?.items.find(same);
  if (was === undefined || !key.items.some(same)) return false;
  const answer = was.answer.trim();
  const at = { exercise: op.exercise, item: op.item };
  const given = op.key?.trim() ?? "";
  if (given !== "") return ctx.pack.solved.fix(key.bookId, key.page, { kind: "answers", ...at, answers: [given, ...(op.verdict === "right" && answer !== "" && answer !== given ? [answer] : [])] }, by) !== undefined;
  if (answer === "" || was.verdict === op.verdict) return false;
  if (op.verdict === "right") return ctx.pack.solved.fix(key.bookId, key.page, { kind: "variant", ...at, answer }, by) !== undefined;
  return op.verdict === "wrong" && ctx.pack.solved.fix(key.bookId, key.page, { kind: "reject", ...at, answer }, by) !== undefined;
}

const LACK: Record<Lack, Bi> = {
  text: { vi: "đoạn văn để đọc", en: "the reading text" },
  recording: { vi: "bài nghe", en: "the recording" },
  picture: { vi: "hình", en: "the picture" },
  question: { vi: "đề bài", en: "the question" },
};

/** "bài nghe của bài 3, đoạn văn để đọc của bài 4"; empty when nothing is missing. */
export function lacksLine(items: readonly KeyItem[]): Bi {
  const pairs = new Map<string, { lack: Lack; exercise: string }>();
  for (const i of items) if (i.lacks !== undefined) pairs.set(`${i.lacks}|${i.exercise}`, { lack: i.lacks, exercise: i.exercise });
  const all = [...pairs.values()];
  return { vi: all.map((p) => `${LACK[p.lack].vi} của bài ${p.exercise}`).join(", "), en: all.map((p) => `${LACK[p.lack].en} of exercise ${p.exercise}`).join(", ") };
}
