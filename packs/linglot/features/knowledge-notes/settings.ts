import { z } from "zod";

/** Knowledge notes (feature architecture §6.6; Điều 9.3, 12.4). Values may be overridden per class. */
export const knowledgeNotesSettingsSchema = z.object({
  /** After a GV or the management answered a family's question through Vinh, Vinh offers to keep the answer as a note. */
  offerAfterRelay: z.boolean(),
  /** How many days a note kept from such an answer is used (it is never used after that). */
  keepDays: z.number().int().min(1).max(365),
});

export type KnowledgeNotesSettings = z.infer<typeof knowledgeNotesSettingsSchema>;

export const KNOWLEDGE_NOTES_DEFAULTS: KnowledgeNotesSettings = {
  offerAfterRelay: true,
  keepDays: 90,
};
