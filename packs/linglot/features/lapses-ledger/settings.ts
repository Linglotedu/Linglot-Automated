import { z } from "zod";

/** The lapse facts the management asks for and decides on (Chương VI). Never an amount of money. */
export const lapsesLedgerSettingsSchema = z.object({
  /** The most facts one list shows; the answer says how many more there are. */
  maxItems: z.number().int().min(5).max(100),
});

export type LapsesLedgerSettings = z.infer<typeof lapsesLedgerSettingsSchema>;

export const LAPSES_LEDGER_DEFAULTS: LapsesLedgerSettings = { maxItems: 30 };
