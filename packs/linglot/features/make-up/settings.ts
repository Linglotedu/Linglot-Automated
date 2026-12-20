import { z } from "zod";

/** Filled by task T9 of the operating plan. */
export const makeUpSettingsSchema = z.object({});

export type MakeUpSettings = z.infer<typeof makeUpSettingsSchema>;

export const MAKE_UP_DEFAULTS: MakeUpSettings = {};
