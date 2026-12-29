import { foldVi, type FamilyCheckInput } from "@linglot/core";

/**
 * The check of what Vinh says to a family (conversation/turn.ts calls it): a link, class, date, hour, weekday, mark or amount
 * of money that is in nothing he was shown. Only such facts are compared; what he may promise or allow, and how he words it,
 * stands in his instructions and in the tools. A sentence that fails is written again once, then left out.
 */

const URL_RE = /https?:\/\/[^\s<>"')]+/giu;
const CLASS_RE = /\b(?:[abc][12]\.\d+|ie\s?\d+)\b/gu;
const DATE_RE = /\b(\d{1,4})[/.-](\d{1,2})(?:[/.-](\d{1,4}))?\b/gu;
const TIME_RE = /\b(\d{1,2})\s*(?::|h|gio)\s*(\d{2})?(?:\s*(am|pm))?(?![\p{L}\d])|\b(\d{1,2})\s*(am|pm)\b/gu;
/** Weekdays on folded text: "thu 5", "thu nam", "chu nhat", "monday". */
const WEEKDAY_RE = /(?<!\b(?:cau|bai|tu|doan|phan|y|lan|cho) )\b(?:thu\s*(2|3|4|5|6|7|hai|ba|tu|nam|sau|bay)|(chu\s*nhat)|(monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/gu;
const WEEKDAY_WORDS: Record<string, string> = {
  "2": "1", hai: "1", "3": "2", ba: "2", "4": "3", tu: "3", "5": "4", nam: "4", "6": "5", sau: "5", "7": "6", bay: "6",
  monday: "1", tuesday: "2", wednesday: "3", thursday: "4", friday: "5", saturday: "6", sunday: "7",
};
/** A mark or an amount of money, on folded text. */
const AMOUNT_RE = /\b(\d{1,2}(?:[.,]\d+)?)\s*(?:diem\b|\/\s*10\b)|\b(\d[\d.,]*)\s*(?:k|d|dong|vnd|nghin|ngan|tram|trieu)\b/gu;

type Tokens = { urls: string[]; classes: Set<string>; dates: Set<string>; times: Set<string>; weekdays: Set<string>; amounts: Set<string> };

const num = (s: string): string => String(Number(s.replace(",", ".")));
const pad2 = (s: string | undefined): string => String(Number(s ?? "0")).padStart(2, "0");

/** The day and month of a date token ("24/12", "2026-12-24", "24-12-2026"), as "d/m". */
function dateKey(a: string, b: string, c: string | undefined): string {
  // yyyy-mm-dd
  if (a.length === 4 && c !== undefined) return `${Number(c)}/${Number(b)}`;
  return `${Number(a)}/${Number(b)}`;
}

/** A time token as "h:mm" in 24 hours ("20h", "20:00", "8 pm", "8:30pm"). */
function timeKey(m: RegExpMatchArray): string {
  const h = Number(m[1] ?? m[4]);
  const ampm = m[3] ?? m[5];
  const hour = ampm === "pm" && h < 12 ? h + 12 : ampm === "am" && h === 12 ? 0 : h;
  return `${hour}:${pad2(m[2])}`;
}

/** Every checked kind of token in `text`; each kind is taken out before the next is read. */
function tokens(text: string): Tokens {
  const urls = [...text.matchAll(URL_RE)].map((m) => m[0].replace(/[.,;:!?]+$/u, ""));
  let t = ` ${foldVi(text.replace(URL_RE, " "))} `;
  const take = (re: RegExp, key: (m: RegExpMatchArray) => string): Set<string> => {
    const found = new Set([...t.matchAll(re)].map(key));
    t = t.replace(re, " ");
    return found;
  };
  const classes = take(CLASS_RE, (m) => m[0].replace(/\s+/gu, ""));
  const amounts = take(AMOUNT_RE, (m) => num((m[1] ?? m[2]) as string));
  const dates = take(DATE_RE, (m) => dateKey(m[1] as string, m[2] as string, m[3]));
  const times = take(TIME_RE, timeKey);
  const weekdays = take(WEEKDAY_RE, (m) => (m[2] !== undefined ? "7" : (WEEKDAY_WORDS[(m[1] ?? m[3]) as string] ?? "?")));
  return { urls, classes, dates, times, weekdays, amounts };
}

/**
 * Why `reply` states something nobody showed him, or undefined. `heard`: the family's own words; a day or an hour they named
 * may be said back to them, a mark, a class or an amount they claim may not.
 */
export function ungrounded(reply: string, facts: unknown, said: string, heard = ""): string | undefined {
  const raw = facts === undefined ? said : `${JSON.stringify(facts)}\n${said}`;
  const c = tokens(raw);
  const theirs = tokens(heard);
  const r = tokens(reply);
  const numbers = new Set([...foldVi(raw).matchAll(/\d+(?:[.,]\d+)?/gu)].map((m) => num(m[0])));
  for (const u of r.urls) if (!raw.includes(u)) return `link ${u}`;
  for (const x of r.classes) if (!c.classes.has(x)) return `class ${x}`;
  for (const x of r.amounts) if (!numbers.has(x)) return `number ${x}`;
  for (const x of r.dates) if (!c.dates.has(x) && !theirs.dates.has(x)) return `date ${x}`;
  for (const x of r.times) if (!c.times.has(x) && !theirs.times.has(x)) return `time ${x}`;
  for (const x of r.weekdays) if (!c.weekdays.has(x) && !theirs.weekdays.has(x)) return `weekday ${x}`;
  return undefined;
}

/** The pack's `conversation.checkFamilyReply`. When no tool brought any facts, what the family said does not count as a source either. */
export function checkFamilyReply(i: FamilyCheckInput): string | undefined {
  return ungrounded(i.reply, i.facts, i.said, i.facts === undefined ? "" : i.heard);
}
