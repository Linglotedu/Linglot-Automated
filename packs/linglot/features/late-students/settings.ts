import { z } from "zod";

/** Filled by task T5 of the operating plan. */
export const lateStudentsSettingsSchema = z.object({});

export type LateStudentsSettings = z.infer<typeof lateStudentsSettingsSchema>;

export const LATE_STUDENTS_DEFAULTS: LateStudentsSettings = {};
