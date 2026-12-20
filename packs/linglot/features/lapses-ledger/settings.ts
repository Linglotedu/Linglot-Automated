import { z } from "zod";

const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u);

/** The weekly list of lapse facts for BQL to confirm or dismiss (Chương VI). Never an amount of money. */
export const lapsesLedgerSettingsSchema = z.object({
  weekly: z.object({
    /** The day (1 = Monday … 7 = Sunday) the list goes to the control group, from `at` until `until` (not sent late). */
    weekday: z.number().int().min(1).max(7),
    at: hm,
    until: hm,
  }),
  /** A fact still pending this many weeks after it was first listed is listed once more, then left pending. */
  staleWeeks: z.number().int().min(1).max(26),
  /** The most facts one list shows; the rest wait for the next list. */
  maxItems: z.number().int().min(5).max(100),
});

export type LapsesLedgerSettings = z.infer<typeof lapsesLedgerSettingsSchema>;

export const LAPSES_LEDGER_DEFAULTS: LapsesLedgerSettings = {
  weekly: { weekday: 1, at: "09:00", until: "13:00" },
  staleWeeks: 4,
  maxItems: 30,
};
