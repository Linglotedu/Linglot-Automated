import { z } from "zod";
import { LEVELS } from "../../src/domain/classes.js";

/** Answer keys (BS-1 §8). One scope for the machine: keys belong to books, not classes. */
export const answerKeysSettingsSchema = z.object({
  /** The usual book of each level. A class on another one has it chosen in chat ("lớp B2.2 dùng sách …") or on the page "Sách". */
  books: z.partialRecord(z.enum(LEVELS), z.string().min(1).max(80)),
  /** How many minutes after a photo or file "đáp án trang 24" or "đáp án sách …" still reads it. */
  photoMinutes: z.number().int().min(1).max(60),
  /** A key file with more pages than this is not read: a whole answer book is prepared by hand. */
  maxFilePages: z.number().int().min(1).max(40),
});

export type AnswerKeysSettings = z.infer<typeof answerKeysSettingsSchema>;

export const ANSWER_KEYS_DEFAULTS: AnswerKeysSettings = { books: { A2: "Prepare 2", B1: "Prepare 4", B2: "Prepare 6", C1: "Prepare 8" }, photoMinutes: 10, maxFilePages: 10 };
