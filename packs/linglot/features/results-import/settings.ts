import { z } from "zod";

/** Filled by task T8 of the operating plan. */
export const resultsImportSettingsSchema = z.object({});

export type ResultsImportSettings = z.infer<typeof resultsImportSettingsSchema>;

export const RESULTS_IMPORT_DEFAULTS: ResultsImportSettings = {};
