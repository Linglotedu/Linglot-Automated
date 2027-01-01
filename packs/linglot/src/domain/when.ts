import { foldVi } from "@linglot/core";
import { addDays, assertDate, weekdayOf } from "./calendar.js";

/*
 * Days and times as people write them. Every tool that takes a day or a time from a person reads it here, so "mai", "thứ 3
 * tuần sau", "20h" or "8 rưỡi tối" mean the same thing everywhere. Anything else is undefined, never a guess.
 */

const pad = (n: number): string => String(n).padStart(2, "0");

const WEEKDAYS: [RegExp, number][] = [
  [/\b(?:thu\s*(?:2|hai)|t2|monday)\b/u, 1],
  [/\b(?:thu\s*(?:3|ba)|t3|tues(?:day)?)\b/u, 2],
  [/\b(?:thu\s*(?:4|tu)|t4|wed(?:nesday)?)\b/u, 3],
  [/\b(?:thu\s*(?:5|nam)|t5|thurs?(?:day)?)\b/u, 4],
  [/\b(?:thu\s*(?:6|sau)|t6|fri(?:day)?)\b/u, 5],
  [/\b(?:thu\s*(?:7|bay)|t7|saturday)\b/u, 6],
  [/\b(?:chu\s*nhat|cn|sunday)\b/u, 7],
];
/**
 * The short English names that are Vietnamese words once the accents are off ("môn", "Tuệ", "buổi thứ 24", "thu tiền", "sát giờ"): read on the
 * text as it was typed, and only where English puts them.
 */
const SHORT = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const SHORT_DAY = [
  /^\s*(mon|tue|thu|sat|sun)\s*$/iu,
  /(?<!\p{L})(?:on|next|this|every|by|until|till|from)\s+(mon|tue|thu|sat|sun)(?!\p{L})/iu,
  /(?<!\p{L}|(?:cô|thầy|chị|anh|em|bạn) )(mon|tue|thu|sat|sun),?\s+(?:\d{1,2}(?::\d{2}|\s*[ap]m)|morning|afternoon|evening|night)/iu,
];
const NEXT_WEEK = /\b(?:tuan (?:sau|toi)|next week|next)\b/u;
const THIS_WEEK = /\b(?:tuan nay|this week|this)\b/u;

/** "mai" (folded), never the name in "cô Mai bận". */
export const TOMORROW = /(?<!\b(?:co|thay|chi|anh|em|ban|ba|gv|ms|miss) )\b(?:ngay mai|mai|tomorrow)\b/u;

const mondayOf = (date: string): string => addDays(date, 1 - weekdayOf(date));

/** The day of the week a text names, 1 for Monday. */
export function weekdayIn(text: string): number | undefined {
  const typed = text.normalize("NFC");
  const short = SHORT_DAY.map((re) => re.exec(typed)?.[1]).find((x) => x !== undefined);
  return WEEKDAYS.find(([re]) => re.test(foldVi(typed).replace(/\s+/gu, " ")))?.[1] ?? (short === undefined ? undefined : SHORT.indexOf(short.toLowerCase()) + 1);
}

/** What stands before a date that is only what the day is counted from: "3 ngày trước 26/1", "thứ 7 tuần trước ngày thi 26/1", "hôm trước ngày 26/1". */
const COUNTED = /(?:(?<!\bthu )\b(\d{1,2}|mot|hai|ba) (ngay|hom|tuan|days?|weeks?) |\b(tuan|week) |\b(ngay|hom|toi|day|evening) )?(?:truoc|before)(?: (?:ngay|hom|buoi|ky|thi|kiem tra|the|exam|test))*\s*$/u;
/** The day so counted back from `date`; `date` itself where nothing is counted ("nộp trước ngày 26/1"), or where the day named is that very date. */
function countedFrom(date: string, lead: string): string {
  const m = COUNTED.exec(lead);
  if (!m) return date;
  if (m[1] !== undefined) return addDays(date, -(Number(m[1]) || ["", "mot", "hai", "ba"].indexOf(m[1])) * (/^(?:tuan|week)/u.test(m[2] as string) ? 7 : 1));
  // Only the day named right before it: "buổi thứ 5 này, nộp trước ngày 26/1" means the 26th.
  const head = lead.slice(0, m.index);
  const wd = WEEKDAYS.find(([re]) => new RegExp(`${re.source}(?: cua)?\\s*$`, "u").test(head))?.[1] ?? (/\bcuoi\s*$/u.test(head) && m[3] !== undefined ? 6 : undefined);
  if (wd === undefined) return m[4] !== undefined ? addDays(date, -1) : date;
  if (wd === weekdayOf(date) && m[3] !== undefined) return date;
  return m[3] !== undefined ? addDays(mondayOf(date), wd - 8) : addDays(date, -((weekdayOf(date) - wd + 7) % 7 || 7));
}

function real(y: number, m: number, d: number): string | undefined {
  const date = `${y}-${pad(m)}-${pad(d)}`;
  try {
    assertDate(date);
    return date;
  } catch {
    return undefined;
  }
}

/**
 * The day (yyyy-mm-dd) a person means: "27/12", "27-12-2026", "2026-12-27", "27 tháng 12", "ngày 27", "mai", "ngày kia", "hôm
 * nay", "thứ 3" (the next one, today included), "thứ 3 tuần sau", "cuối tuần", "tuần sau", "3 ngày nữa", "cuối tháng", "3 ngày trước 26/1", "thứ 7 tuần trước ngày 26/1". A whole
 * week or a month's end is its first day, or its last with `end` (the last day of a pause). A day and month without a year is
 * the next one, or a past one no more than `past` days ago (default 60).
 */
export function readDate(text: string, today: string, o: { end?: boolean; past?: number } = {}): string | undefined {
  const typed = text.normalize("NFC");
  const t = foldVi(typed).replace(/\s+/gu, " ").trim();
  const iso = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/u.exec(t);
  if (iso) return real(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const dm = /(?<![\p{L}\d./-])(\d{1,2})\s*[/.-]\s*(\d{1,2})(?:\s*[/.-]\s*(\d{4}|\d{2}))?(?![\d/-])/u.exec(t) ?? /\b(\d{1,2}) thang (\d{1,2})(?: (?:nam )?(\d{4}))?\b/u.exec(t);
  if (dm) {
    const [d, m] = [Number(dm[1]), Number(dm[2])];
    const y = Number(today.slice(0, 4));
    const near = real(y, m, d);
    const date = dm[3] !== undefined ? real(Number(dm[3].length === 2 ? `20${dm[3]}` : dm[3]), m, d) : near !== undefined && near >= addDays(today, -(o.past ?? 60)) ? near : real(y + 1, m, d);
    return date === undefined ? undefined : countedFrom(date, t.slice(0, dm.index));
  }
  const ahead = /\b(\d{1,2}|mot|hai|ba) (ngay|hom|tuan|days?|weeks?) (?:nua|toi|from now)\b/u.exec(t);
  if (ahead) {
    const n = Number(ahead[1]) || ["", "mot", "hai", "ba"].indexOf(ahead[1] as string);
    return addDays(today, /^(?:tuan|week)/u.test(ahead[2] as string) ? n * 7 : n);
  }
  const wd = weekdayIn(typed);
  if (wd !== undefined) {
    if (NEXT_WEEK.test(t)) return addDays(mondayOf(today), 7 + wd - 1);
    if (THIS_WEEK.test(t)) return addDays(mondayOf(today), wd - 1);
    return addDays(today, (wd - weekdayOf(today) + 7) % 7);
  }
  if (/\b(?:hom nay|toi nay|chieu nay|sang nay|today|tonight)\b/u.test(t)) return today;
  if (/\b(?:hom kia)\b/u.test(t)) return addDays(today, -2);
  if (/\b(?:hom qua|toi qua|yesterday)\b/u.test(t)) return addDays(today, -1);
  if (/\b(?:ngay kia|ngay mot)\b/u.test(t)) return addDays(today, 2);
  if (TOMORROW.test(t)) return addDays(today, 1);
  if (/\b(?:cuoi tuan|weekend)\b/u.test(t)) return addDays(mondayOf(today), (NEXT_WEEK.test(t) ? 7 : 0) + (o.end ? 6 : 5));
  if (NEXT_WEEK.test(t)) return addDays(mondayOf(today), o.end ? 13 : 7);
  if (/\b(?:tuan nay|this week)\b/u.test(t)) return o.end ? addDays(mondayOf(today), 6) : today;
  if (/\b(?:cuoi thang|end of the month)\b/u.test(t)) {
    const [y, m] = today.split("-").map(Number) as [number, number];
    return addDays(m === 12 ? `${y + 1}-01-01` : `${y}-${pad(m + 1)}-01`, -1);
  }
  // "ngày 27": the next such day of a month.
  const day = /\b(?:ngay|mung|mong) (\d{1,2})\b/u.exec(t);
  if (day) {
    let [y, m] = today.split("-").map(Number) as [number, number];
    for (let i = 0; i < 3; i++) {
      const date = real(y, m, Number(day[1]));
      if (date !== undefined && date >= today) return date;
      [y, m] = m === 12 ? [y + 1, 1] : [y, m + 1];
    }
  }
  return undefined;
}

/** "21-27/12", "28/12 - 3/1/2027", "từ 21/12 đến 27/12": the month and the year of the first day may stand only at the second. */
const DAYS_OF_WEEK = /(?<![\p{L}\d/.-])(\d{1,2})(?:\s*[/.]\s*(\d{1,2})(?:\s*[/.]\s*(\d{4}))?)?\s*(?:[-–—]|den|to)\s*\d{1,2}\s*[/.]\s*(\d{1,2})(?!\d)(?:\s*[/.]\s*(\d{4}))?/u;
function firstDayOf(span: RegExpExecArray): string {
  const [, day = "", month = span[4] ?? "", own, last = "", year] = span;
  const its = own ?? (year === undefined ? undefined : String(Number(year) - (Number(month) > Number(last) ? 1 : 0)));
  return [day, month, ...(its === undefined ? [] : [its])].join("/");
}

/**
 * The Monday of the week a person names, also inside a sentence: “tuần trước”, “tuần rồi”, “tuần này”, “tuần sau”, its days (“21-27/12”) or one
 * of them (“7/12”); undefined when it is none of these. A day without a year is the nearest one: on 4/1, “28/12” is last week's.
 */
export function readWeek(text: string, today: string): string | undefined {
  const t = foldVi(text).replace(/\s+/gu, " ").trim();
  if (/\btuan (?:(?:vua )?(?:truoc|roi|qua) nua|kia)\b/u.test(t)) return addDays(mondayOf(today), -14);
  if (/\btuan (?:vua )?(?:truoc|roi|qua)\b|\blast week\b|^last$/u.test(t)) return addDays(mondayOf(today), -7);
  if (/\btuan moi\b|^this$/u.test(t)) return mondayOf(today);
  const span = DAYS_OF_WEEK.exec(t);
  const said = span === null ? text : firstDayOf(span);
  const day = readDate(said, today, { past: 400 });
  if (day === undefined) return undefined;
  const far = !/\d{4}/u.test(said) && day > addDays(today, 180);
  const near = far ? (real(Number(day.slice(0, 4)) - 1, Number(day.slice(5, 7)), Number(day.slice(8, 10))) ?? day) : day;
  // Some count a week from Sunday to Sunday: it is the one its middle is in.
  return mondayOf(span === null ? near : addDays(near, 3));
}

/** "tuần rồi", "tuần 21-27/12": where a sentence names a week. */
const NAMED_WEEK = /(?<!\p{L})tuần\s+(?:này|trước(?:\s+nữa)?|rồi|qua|vừa\s+(?:rồi|qua|trước)|sau|mới|(?:từ\s+)?\d{1,2}(?:\s*[/.]\s*\d{1,2}(?:\s*[/.]\s*\d{2,4})?)?(?:\s*(?:-|–|—|đến)\s*\d{1,2}\s*[/.]\s*\d{1,2}(?:\s*[/.]\s*\d{2,4})?)?)/iu;

/** The days of a week without the word: "21-27/12". Fewer days ("8-9/10") are no week. */
function daysIn(text: string): string | undefined {
  const span = DAYS_OF_WEEK.exec(foldVi(text));
  if (span === null) return undefined;
  const [, day, month, , last] = span;
  const end = /(\d{1,2})\s*[/.]\s*\d{1,2}(?:\s*[/.]\s*\d{4})?$/u.exec(span[0])?.[1];
  const apart = (Date.UTC(2025, Number(last) - 1, Number(end)) - Date.UTC(2025, Number(month ?? last) - 1, Number(day))) / 86_400_000;
  return [apart, apart + 365].some((n) => n >= 4 && n <= 7) ? span[0] : undefined;
}

/** The Monday of the week a sentence names, by the word "tuần" or by its days ("21-27/12"); its other figures ("Hà 9/12") are never taken for a day. */
export function weekIn(text: string, today: string): string | undefined {
  const named = NAMED_WEEK.exec(text.normalize("NFC"))?.[0] ?? daysIn(text);
  return named === undefined ? undefined : readWeek(named, today);
}

/** Folded text with its spoken times written as digits: "8 rưỡi" → "8h30", "8h kém 15" → "7h45", "8 giờ" → "8h". */
export function plainTimes(folded: string): string {
  return folded
    .replace(/\b(\d{1,2})\s*(?:h|g|gio)?\s*ruoi\b/gu, "$1h30")
    .replace(/\b(\d{1,2})\s*(?:h|g|gio)?\s*kem\s*(\d{1,2})(?:\s*(?:phut|p)\b)?/gu, (all: string, h: string, m: string) => (Number(h) > 0 && Number(m) > 0 && Number(m) < 60 ? `${Number(h) - 1}h${pad(60 - Number(m))}` : all))
    .replace(/\b(\d{1,2})\s*gio\b/gu, "$1h");
}

/** The time (HH:mm) a person means by "20h", "20h30", "20:30", "8 rưỡi tối", "8 giờ tối", "8pm", "8h kém 15 tối"; a bare "20" too. */
export function readClock(text: string): string | undefined {
  // "tới 8h" is until; "tối 8h" the evening: told apart before the accents go.
  const t = plainTimes(foldVi(text.normalize("NFC").replace(/^\s*tới\s+/iu, ""))).replace(/^\s*(?:luc|vao|tu|den|at|from|to|until)\s+(?=.*\d)/u, "").trim();
  const m = /^(?:(sang|trua|chieu|toi|dem)\s+)?(\d{1,2})(?:\s*(?:h|g|:|\.)\s*(\d{2})?)?\s*(?:p|phut)?\s*(am|pm|sang|trua|chieu|toi|dem)?[\s.!]*$/u.exec(t);
  if (!m) return undefined;
  let h = Number(m[2]);
  const min = Number(m[3] ?? "0");
  if (h > 23 || min > 59) return undefined;
  const part = m[4] ?? m[1];
  if ((part === "pm" || part === "chieu" || part === "toi" || (part === "dem" && h >= 6) || (part === "trua" && h < 5)) && h < 12) h += 12;
  if ((part === "am" || part === "dem") && h === 12) h = 0;
  return `${pad(h)}:${pad(min)}`;
}

/** A time inside a sentence ("mai 8 rưỡi tối", "20h thứ 3", "chiều mai 3h"). */
export const CLOCK = /(?<!\p{L})(?:(?:sáng|trưa|chiều|tối|sang|trua|chieu|toi)\s+)?\d{1,2}(?:\s*(?:h|g|giờ|gio|:)\s*(?:\d{2}|rưỡi|ruoi|kém\s*\d{1,2}|kem\s*\d{1,2})?|\s*(?:rưỡi|ruoi)|\s*(?=am\b|pm\b))(?:\s*(?:sáng|trưa|chiều|tối|đêm|sang|trua|chieu|toi|dem|am|pm)(?!\p{L}))?/iu;

/** Does a sentence name times, and only of the morning ("9h sáng chủ nhật", "sáng chủ nhật lúc 9h")? A bare "8h" may be the evening's, and "sang 8h" is "to 8h". */
export function onlyMorning(text: string): boolean {
  const t = text.normalize("NFC");
  const day = /(?<!\p{L})sáng(?!\p{L})/iu.test(t) && !/(?<!\p{L})(?:trưa|chiều|tối|đêm)(?!\p{L})/iu.test(t);
  const times = [...t.matchAll(new RegExp(CLOCK.source, "giu"))].map((m) => m[0]);
  return times.length > 0 && times.every((x) => (readClock(x) ?? "24:00") < "12:00" && (day || /(?:sáng|sang|am)\s*$/iu.test(x)));
}
