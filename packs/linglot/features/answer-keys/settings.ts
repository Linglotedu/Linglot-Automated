import { z } from "zod";

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u);

/** Answer keys (feature design §5.1). One scope for the machine: keys belong to books, not classes. */
export const answerKeysSettingsSchema = z.object({
  /**
   * The book each class works from, by class id ("B2.2") or level ("B2"): a class's own entry comes first, then the book
   * its GV named ("lớp B2.2 dùng sách …"), then its level's entry. Read-only on the page (Tri).
   */
  books: z.record(z.string().min(1), z.string().min(1).max(80)),
  /** When the daily question about missing keys and books goes to each GV (Vietnam time). */
  askAt: hhmm,
  /** How many minutes after a photo "đáp án trang 24" still reads it. */
  photoMinutes: z.number().int().min(1).max(60),
});

export type AnswerKeysSettings = z.infer<typeof answerKeysSettingsSchema>;

export const ANSWER_KEYS_DEFAULTS: AnswerKeysSettings = { books: {}, askAt: "08:00", photoMinutes: 10 };
