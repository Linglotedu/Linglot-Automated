import { z } from "zod";

const text = z.string().max(1500);

/**
 * What families are told when they ask how to hand in homework or where the book files are (`howto`), per level. Set by
 * BQL on the admin page; empty means nothing is set for that level (the question then goes to a person).
 */
export const familyQaSettingsSchema = z.object({
  howto: z.object({ A2: text, B1: text, B2: text, C1: text, IELTS: text }),
});

export type FamilyQaSettings = z.infer<typeof familyQaSettingsSchema>;

export const FAMILY_QA_DEFAULTS: FamilyQaSettings = { howto: { A2: "", B1: "", B2: "", C1: "", IELTS: "" } };
