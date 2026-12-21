import { z } from "zod";

const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u);

/** The lapse facts the management asks for and decides on (Chương VI). Never an amount of money. */
export const lapsesLedgerSettingsSchema = z.object({
  /** The short Monday message to the control group about last week's lapses, from `at` until `until` (not sent late). */
  weekly: z.object({
    weekday: z.number().int().min(1).max(7),
    at: hm,
    until: hm,
  }),
  /** The most facts one list shows; the answer says how many more there are. */
  maxItems: z.number().int().min(5).max(100),
});

export type LapsesLedgerSettings = z.infer<typeof lapsesLedgerSettingsSchema>;

export const LAPSES_LEDGER_DEFAULTS: LapsesLedgerSettings = { weekly: { weekday: 1, at: "08:30", until: "12:00" }, maxItems: 30 };
