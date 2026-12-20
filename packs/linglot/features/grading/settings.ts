import { z } from "zod";
import { zTime } from "@linglot/core";

/** Grading (feature design §5.1 steps 1–3). Per class: a class may keep its own threshold. */
export const gradingSettingsSchema = z.object({
  /** An answer read with a confidence below this is "unsure" (never wrong): the GV decides it. */
  unsureBelow: z.number().min(0).max(1),
  /** At most this many pages of one PDF are graded; the student is told about the rest. */
  maxPdfPages: z.number().int().min(1).max(30),
  /** Strict spelling (Q-17): only the key's own answers count; off, one wrong letter is allowed in a word of five or more. */
  strictSpelling: z.boolean(),
  /**
   * Whose voice the comment is in (Q-13): `teacher` writes as the class's GV to the student ("cô/em", or the GV's own title
   * from `persona.titles`), framed by Vinh when it is sent; `persona` writes in Vinh's own tone. The GV approves either.
   */
  commentVoice: z.enum(["teacher", "persona"]),
  /** Sunday: the week's graded work goes to the class's GV by direct message, one batch to approve (08:00). */
  batchAt: zTime,
  /** Sunday: the GV is reminded when the batch still waits (20:00). */
  reminderAt: zTime,
  /** Monday: a batch still open is reported to BQL, who may approve it, and a fact is noted for the GV (11:00, Điều 19 b). */
  bqlAt: zTime,
  /** Every day: work graded after its week's batch went out goes to the GV as a late batch, when there is any (18:00). */
  lateBatchAt: zTime,
  /** At most this many page images in one message to the GV; a student's pages are never split unless they have more. */
  imagesPerMessage: z.number().int().min(1).max(20),
  /**
   * The level gate (feature design §5.1; Phase 3 plan, Task 9): a level's grading reaches its GVs only once the eval set
   * (`grading-eval`) gave item agreement of at least `evalItems` on at least `evalPages` pages; until then its classes are
   * graded silently, even in `confirm`. Not per class: a level passes or not.
   */
  gate: z.object({ evalItems: z.number().min(0.5).max(1), evalPages: z.number().int().min(1).max(1000) }),
});

export type GradingSettings = z.infer<typeof gradingSettingsSchema>;

export const GRADING_DEFAULTS: GradingSettings = {
  unsureBelow: 0.8,
  maxPdfPages: 10,
  strictSpelling: true,
  commentVoice: "teacher",
  batchAt: "08:00",
  reminderAt: "20:00",
  bqlAt: "11:00",
  lateBatchAt: "18:00",
  imagesPerMessage: 8,
  gate: { evalItems: 0.95, evalPages: 30 },
};
