import { z } from "zod";
import type { Bi } from "@linglot/core";
import { normalizeLabel, type KeyItem, type Lack } from "../../src/domain/scoring.js";
import { FEATURE_ID, type Ctx } from "./engine.js";

/**
 * Solving an exercise nobody has the key of (`exercise-solve.v1.md`). The model only gives answers and says which it is sure of; an
 * unsure one, or one the page lacks something for, becomes an item that is always left to the teacher. Scores are counted in code.
 */
export const SOLVE_PROMPT = "exercise-solve";
/** A whole page of answers is longer, and takes longer, than an ordinary call. */
export const LONG_CALL = { maxTokens: 16_000, timeoutMs: 120_000 };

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
              exercise: z.string().min(1).max(20),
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
    { tier: "vision", feature: FEATURE_ID, prompt: SOLVE_PROMPT, ...LONG_CALL },
  );
  return out.pages.filter((p) => p.image <= images.length).map((p) => ({ image: p.image, ...(p.page != null ? { page: p.page } : {}), cut: p.cut === true, items: itemsOf(p.exercises) }));
}

function itemsOf(exercises: z.infer<typeof solvedSchema>["pages"][number]["exercises"]): KeyItem[] {
  const out = new Map<string, KeyItem>();
  for (const ex of exercises) {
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
