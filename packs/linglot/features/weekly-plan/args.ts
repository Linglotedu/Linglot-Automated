import { z } from "zod";

const bi = z.object({ vi: z.string(), en: z.string() });

/** The plan the GV is asked to approve, worked out by the tick; the approval text, the corrections and the post read only this. */
export const planSchema = z.object({
  header: z.string(),
  days: z.array(z.object({ label: bi, tasks: z.array(z.string()) })),
  assignments: z.array(
    z.object({
      kind: z.enum(["workbook", "k12", "shadowing", "summary", "notebook", "workbook_fix", "writing_fix", "supplementary", "test"]),
      title: z.string(),
      dueAt: z.string(),
      sessionId: z.string().optional(),
    }),
  ),
});

export const planPostArgs = z.object({
  classId: z.string().min(1),
  isoWeek: z.string().regex(/^\d{4}-W\d{2}$/u),
  /** The class's GV, put here by the tick (People.gvOf): no person can choose who approves. */
  gvId: z.string().min(1),
  withSupplementary: z.boolean(),
  /** The draft round: "1" for the first, a later one for each corrected draft. */
  nonce: z.string().min(1),
  /** How many supplementary items the GV is shown (the items themselves are read when the plan is approved). */
  supplementaryCount: z.number().int().min(0),
  /** The text items the GV is shown, word for word, and how many photos and files come with them. */
  supplementaryTexts: z.array(z.string()).default([]),
  supplementaryPhotos: z.number().int().min(0).default(0),
  supplementaryFiles: z.number().int().min(0).default(0),
  plan: planSchema,
  /** A corrected draft: the lines that changed, shown to the GV with the whole plan. */
  changes: bi.optional(),
});
export type PlanPostArgs = z.infer<typeof planPostArgs>;
export type PlanData = z.infer<typeof planSchema>;
