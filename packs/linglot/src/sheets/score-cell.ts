/** Days from the Sheets epoch (1899-12-30) to 1970-01-01. */
const SHEETS_EPOCH_MS = Date.UTC(1899, 11, 30);

const isScore = (n: number): boolean => Number.isFinite(n) && n >= 0 && n <= 10;

/**
 * A score Sheets turned into a date by reading "9.5" as day 9, month 5: the day is the whole part and the month the
 * decimals ("9.5" → May, "8.12" → December). Anything that does not come back as a score from 0 to 10 is not one.
 */
function scoreFromDayMonth(day: number, month: number): number | undefined {
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const score = day + (month < 10 ? month / 10 : month / 100);
  return isScore(score) ? Math.round(score * 100) / 100 : undefined;
}

/**
 * The score in a THỐNG KÊ BÀI TẬP cell (feature design §2.3): a number from 0 to 10, written "9.5" or "9,5", or an old
 * cell Sheets stored as a date ("2026-05-09" or its serial number → 9.5, "2026-08-07" → 7.8). Anything else
 * (text, a level such as "Hoàn thành", a score above 10) gives undefined.
 */
export function scoreFromSheetCell(v: string | number): number | undefined {
  if (typeof v === "number") {
    if (!Number.isFinite(v) || v < 0) return undefined;
    if (v <= 10) return v;
    // A larger number is a date serial when the column was formatted as a date.
    const d = new Date(SHEETS_EPOCH_MS + Math.floor(v) * 86_400_000);
    return scoreFromDayMonth(d.getUTCDate(), d.getUTCMonth() + 1);
  }
  const s = v.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (iso) {
    const [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    const date = new Date(Date.UTC(y, m - 1, d));
    if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return undefined;
    return scoreFromDayMonth(d, m);
  }
  if (!/^\d{1,2}(?:[.,]\d{1,2})?$/.test(s)) return undefined;
  const n = Number(s.replace(",", "."));
  return isScore(n) ? n : undefined;
}
