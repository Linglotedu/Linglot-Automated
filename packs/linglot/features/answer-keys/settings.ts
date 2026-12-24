import { z } from "zod";

/** Answer keys (BS-1 §8). One scope for the machine: keys belong to books, not classes. */
export const answerKeysSettingsSchema = z.object({
  /**
   * The book each class works from, by class id ("B2.2") or level ("B2"): a class's own entry comes first, then the book
   * its teacher named ("lớp B2.2 dùng sách …"), then its level's entry. Read-only on the page (Tri).
   */
  books: z.record(z.string().min(1), z.string().min(1).max(80)),
  /** How many minutes after a photo or file "đáp án trang 24" or "đáp án sách …" still reads it. */
  photoMinutes: z.number().int().min(1).max(60),
  /** A key file with more pages than this is not read: a whole answer book is prepared by hand. */
  maxFilePages: z.number().int().min(1).max(40),
});

export type AnswerKeysSettings = z.infer<typeof answerKeysSettingsSchema>;

export const ANSWER_KEYS_DEFAULTS: AnswerKeysSettings = { books: {}, photoMinutes: 10, maxFilePages: 10 };
