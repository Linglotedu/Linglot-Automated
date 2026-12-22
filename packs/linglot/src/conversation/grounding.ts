import { foldVi, type FamilyCheckInput } from "@linglot/core";

/**
 * The check of what Vinh says to a family (conversation/turn.ts calls it), kept to what would do harm: a lesson day, hour,
 * date, mark, amount, class or link that is in nothing he was shown, and a permission nobody gave. How he words it, and what
 * the facts mean, is his. A sentence that fails is written again once, then left out.
 */

// --- the fact check --------------------------------------------------------------------------------------------------------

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

// --- promises --------------------------------------------------------------------------------------------------------------

/** Words that allow or promise something (folded): only the person in charge decides those, so the facts must already say so. */
const PROMISE_RE =
  /\bcho phep\b|\bhua\b|\bse cho\b|\bnop muon (?:cung )?duoc\b|\bduoc (?:nop muon|gia han)\b|\bhoan tien\b|\bmien phi\b|\bgiam hoc phi\b|\ballow\w*\b|\bpromis\w*\b|\brefund\w*\b/gu;

/** True when `phrase` (folded) appears in `corpusFolded` as whole words, not inside a longer word ("hua" is not in "chua"). */
function hasWords(corpusFolded: string, phrase: string): boolean {
  const escaped = phrase.trim().replace(/[.*+?^${}()|[\]\\]/gu, "\\$&").replace(/\s+/gu, "\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "u").test(corpusFolded);
}

/** A promise or a permission in the reply that the facts and the plain answer do not already state, or undefined. */
function promiseUngrounded(reply: string, corpusFolded: string): string | undefined {
  for (const m of ` ${foldVi(reply)} `.matchAll(PROMISE_RE)) if (!hasWords(corpusFolded, m[0])) return `promise ${m[0]}`;
  return undefined;
}

/**
 * Why `reply` states something nobody showed him, or undefined. `heard`: the family's own words; a day or an hour they named
 * may be said back to them, a mark, a class or a permission they claim may not.
 */
export function ungrounded(reply: string, facts: unknown, said: string, heard = ""): string | undefined {
  const raw = `${JSON.stringify(facts)}\n${said}`;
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
  return promiseUngrounded(reply, foldVi(raw));
}

// --- a reply no tool answered -----------------------------------------------------------------------------------------------

/** The centre's facts he may only state from a tool (folded): a weekday or an hour, money, a score, a status, a promise. */
const CENTRE_FACTS: [string, RegExp][] = [
  ["ngày trong tuần", /(?<!\b(?:cau|bai|tu|doan|phan|y|lan|cho) )\b(?:thu (?:[2-7]|hai|ba|tu|nam|sau|bay)|chu nhat)\b/gu],
  ["giờ", /\b\d{1,2}\s*(?:h|gio)(?:\s*\d{2})?\b|\b\d{1,2}:\d{2}\b/gu],
  ["ngày", /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/gu],
  ["tiền", /\b\d[\d.,]*\s*(?:k|d|dong|vnd|nghin|ngan|tram|trieu)\b/gu],
  ["điểm", /\b\d{1,2}(?:[.,]\d)?\s*(?:diem\b|\/\s*10\b)|\bduoc \d{1,2}(?:[.,]\d)? diem\b/gu],
  ["lớp", CLASS_RE],
  ["tình trạng bài", /\b(?:da nop|chua nop|con thieu|nop muon|nop du|da cham|chua cham)\b/gu],
  ["lời hứa", /\b(?:cho phep|gia han|hoan tien|mien phi|giam hoc phi|hoc phi|duoc nghi|khong can nop|hua|doi lop|chuyen lop)\b/gu],
];

/** "chị nói là …", "you said …": the words that follow are theirs, not the centre's. */
const THEIR_WORDS = /\b(?:chi|anh|con|em|me|bo|co|chu|bac|minh)(?: co| vua| da)? (?:noi|nhan|hoi|viet|ke)(?: la| rang)?\b|\byou (?:said|asked|wrote|mentioned)\b/u;
/** Agreeing turns a repeated claim into the centre's own word ("đúng như chị nói", "vâng, …"). */
const AGREES = /\b(?:dung|chinh xac|tat nhien|duoc a|ok|yes|right|of course)\b/u;

/**
 * Why a reply that no tool answered states a fact of the centre, or undefined. What a family says is no source: "cô hứa cho
 * con nộp muộn rồi mà" must not come back confirmed. Their words may only be repeated as theirs, in quotes or after
 * "chị nói là", in a sentence that does not agree with them. `said`: a tool's plain answer that came without data.
 */
export function unsupported(reply: string, heard: string, said = ""): string | undefined {
  const theirs = foldVi(heard);
  const ours = foldVi(said);
  for (const sentence of reply.split(/(?<=[.!?…])\s+|\n+/u)) {
    const text = foldVi(sentence);
    for (const [what, re] of CENTRE_FACTS) {
      for (const m of text.matchAll(re)) {
        if (hasWords(ours, m[0])) continue;
        const before = text.slice(0, m.index);
        const attributed = THEIR_WORDS.test(before) || /[“"][^”"]*$/u.test(before);
        if (!(attributed && !AGREES.test(text) && hasWords(theirs, m[0]))) return `${what} "${m[0].trim()}"`;
      }
    }
  }
  return undefined;
}

/** The pack's `conversation.checkFamilyReply`. */
export function checkFamilyReply(i: FamilyCheckInput): string | undefined {
  return i.facts === undefined ? unsupported(i.reply, i.heard, i.said) : ungrounded(i.reply, i.facts, i.said, i.heard);
}
