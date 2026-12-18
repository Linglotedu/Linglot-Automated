import { z } from "zod";
import { zTime } from "@linglot/core";
import { zClassId } from "../../src/class-id.js";

export const registrySettingsSchema = z
  .object({
    /** The sync job looks every 10 minutes and runs when this many hours have passed since the last one. */
    syncEveryHours: z.number().int().min(1).max(168),
    /** A student match at or above this is applied. */
    apply: z.number().min(0).max(1),
    /** A match from this up to `apply` is asked about; below it there is no match. */
    confirm: z.number().min(0).max(1),
    /** Items in the one daily confirmation message. */
    maxConfirmPerDay: z.number().int().min(1).max(50),
    /** When the daily confirmation message goes to the control room. */
    confirmAt: zTime,
    /** When the class sheets are read every day. */
    rosterImportAt: zTime,
    /** The class sheets: spreadsheet id per class. */
    sheets: z.array(z.object({ classId: zClassId, sheetId: z.string().min(1) })).refine((l) => new Set(l.map((x) => x.classId)).size === l.length, { message: "a class appears twice" }),
    /** Group names the rules propose as control, test and staff groups (the real ones are pinned by id). */
    names: z.object({ control: z.array(z.string().min(1)), test: z.array(z.string().min(1)), staff: z.array(z.string().min(1)) }),
  })
  .refine((s) => s.confirm <= s.apply, { message: "confirm must not be above apply", path: ["confirm"] });

export type RegistrySettings = z.infer<typeof registrySettingsSchema>;

export const REGISTRY_DEFAULTS: RegistrySettings = {
  syncEveryHours: 6,
  apply: 0.9,
  confirm: 0.6,
  maxConfirmPerDay: 10,
  confirmAt: "18:00",
  rosterImportAt: "06:00",
  sheets: [],
  names: {
    control: ["XÂY ZALO LÀM VIỆC"],
    test: ["Linglot – Thử nghiệm", "Testing ground"],
    staff: ["GV LINGLOT ONLINE"],
  },
};
