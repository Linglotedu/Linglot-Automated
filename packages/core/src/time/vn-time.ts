/**
 * Vietnam time (Asia/Ho_Chi_Minh, UTC+7, no DST). Pure arithmetic on UTC so the result never
 * depends on the machine's time zone.
 */
const VN_OFFSET_MS = 7 * 3_600_000;
const DAY_MS = 86_400_000;

export type VnWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface VnParts {
  y: number;
  m: number;
  d: number;
  hh: number;
  mm: number;
  /** 1 = Thứ 2 (Monday) … 7 = Chủ nhật (Sunday). */
  weekday: VnWeekday;
}

export function vnParts(d: Date): VnParts {
  const shifted = new Date(d.getTime() + VN_OFFSET_MS);
  const dow = shifted.getUTCDay(); // 0 = Sunday
  return {
    y: shifted.getUTCFullYear(),
    m: shifted.getUTCMonth() + 1,
    d: shifted.getUTCDate(),
    hh: shifted.getUTCHours(),
    mm: shifted.getUTCMinutes(),
    weekday: (dow === 0 ? 7 : dow) as VnWeekday,
  };
}

/** The instant at which the Vietnam wall clock reads y-m-d hh:mm. */
export function vnDate(y: number, m: number, d: number, hh = 0, mm = 0): Date {
  return new Date(Date.UTC(y, m - 1, d, hh, mm) - VN_OFFSET_MS);
}

/** ISO 8601 week of the Vietnam calendar date, e.g. "2026-W51". */
export function isoWeekVn(d: Date): string {
  const p = vnParts(d);
  const day = Date.UTC(p.y, p.m - 1, p.d);
  // The ISO week belongs to the year of its Thursday.
  const thursday = new Date(day + (4 - p.weekday) * DAY_MS);
  const year = thursday.getUTCFullYear();
  const week = Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / DAY_MS / 7) + 1;
  return `${year}-W${String(week).padStart(2, "0")}`;
}

function parseHm(hm: string): { hh: number; mm: number } {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hm);
  const hh = match ? Number(match[1]) : NaN;
  const mm = match ? Number(match[2]) : NaN;
  if (!match || hh > 23 || mm > 59) throw new Error(`Invalid time "${hm}", expected HH:mm`);
  return { hh, mm };
}

/** The first instant strictly after `from` at which Vietnam reads the given weekday and HH:mm. */
export function nextVnTime(from: Date, weekday: VnWeekday, hm: string): Date {
  const { hh, mm } = parseHm(hm);
  const p = vnParts(from);
  const daysAhead = (weekday - p.weekday + 7) % 7;
  let candidate = vnDate(p.y, p.m, p.d + daysAhead, hh, mm);
  if (candidate.getTime() <= from.getTime()) candidate = vnDate(p.y, p.m, p.d + daysAhead + 7, hh, mm);
  return candidate;
}

/** True from `start` (inclusive) to `end` (exclusive) on the Vietnam clock; the range may cross midnight. */
export function inQuietHours(d: Date, start = "23:30", end = "06:00"): boolean {
  const s = parseHm(start);
  const e = parseHm(end);
  const p = vnParts(d);
  const t = p.hh * 60 + p.mm;
  const from = s.hh * 60 + s.mm;
  const to = e.hh * 60 + e.mm;
  if (from === to) return false;
  return from < to ? t >= from && t < to : t >= from || t < to;
}
