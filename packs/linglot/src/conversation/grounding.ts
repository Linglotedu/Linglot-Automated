import { foldVi, type FamilyCheckInput } from "@linglot/core";

/**
 * The check of what Vinh says to a family (conversation/turn.ts calls it): when a tool answered, every number, date, time,
 * class, link and name, every status of a piece of work and every promise must be in what the tool returned; when none
 * did (a hint for homework, a thank-you), he may not state any of the centre's facts at all, also not one the family claims. The check, not the prompt,
 * is the guarantee against an invented fact: a reply that fails it is written again once, then the tool's plain answer is sent.
 */

// --- the fact check --------------------------------------------------------------------------------------------------------

const URL_RE = /https?:\/\/[^\s<>"')]+/giu;
const CLASS_RE = /\b(?:[abc][12]\.\d+|ie\s?\d+)\b/gu;
const DATE_RE = /\b(\d{1,4})[/.-](\d{1,2})(?:[/.-](\d{1,4}))?\b/gu;
const TIME_RE = /\b(\d{1,2})\s*(?::|h|gio)\s*(\d{2})?(?:\s*(am|pm))?(?![\p{L}\d])|\b(\d{1,2})\s*(am|pm)\b/gu;
const NUMBER_RE = /\d+(?:[.,]\d+)?/gu;
/** Weekdays on folded text: "thu 5", "thu nam", "chu nhat", "monday". */
const WEEKDAY_RE = /\b(?:thu\s*(2|3|4|5|6|7|hai|ba|tu|nam|sau|bay)|(chu\s*nhat)|(monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/gu;
const WEEKDAY_WORDS: Record<string, string> = {
  "2": "1", hai: "1", "3": "2", ba: "2", "4": "3", tu: "3", "5": "4", nam: "4", "6": "5", sau: "5", "7": "6", bay: "6",
  monday: "1", tuesday: "2", wednesday: "3", thursday: "4", friday: "5", saturday: "6", sunday: "7",
};
/** A capitalised word: a name, unless the facts hold it or it is a common word at the start of a sentence. */
const WORD_RE = /\p{Lu}[\p{L}\p{M}]*/gu;
/** Weekday phrases on the original text, taken out before names are read ("Thứ 5", "Chủ nhật", "Friday"). */
const WEEKDAY_ORIGINAL_RE = /(?:thứ\s*(?:[2-7]|hai|ba|tư|năm|sáu|bảy)|chủ\s*nhật|\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))/giu;
/** True when the word at `index` starts a sentence (or a line, a quote, a bracket). */
const startsSentence = (text: string, index: number): boolean => /(?:^|[.!?:;\n(“"'-])\s*$/u.test(text.slice(0, index));

/** Capitalised words that may stand anywhere: things, not people (folded). */
const PROPER = new Set(["i", "workbook", "shadowing", "zoom", "zalo", "k", "unit", "lesson", "test", "ok", "link", "ielts", "english", "tak12"]);

/**
 * Words a sentence may start with (folded): pronouns, particles and plain words. Words that are also common given names
 * (An, Mai, Hiền, Thanh, Đạt, Chi…) are left out on purpose: a sentence starting with one is checked like a name. A word
 * missing here only makes the template be used, never a wrong reply.
 */
const SENTENCE_START = new Set([
  // Vietnamese
  "da", "vang", "a", "em", "anh", "chi", "co", "thay", "chau", "con", "ban", "cac", "tuan", "hom", "nay", "lop", "bai", "han",
  "chua", "dang", "se", "neu", "khi", "sau", "truoc", "toi", "chieu", "trua", "ngay", "diem", "ket", "qua", "cam", "on",
  "chuc", "xin", "nhom", "theo", "trong", "ve", "luc", "buoi", "lich", "ke", "thong", "nop", "muon", "roi", "moi", "cung",
  "van", "nhung", "va", "de", "cho", "voi", "den", "het", "khong", "duoc", "nho", "nhac", "gui", "tra", "hoi", "xem", "lam",
  "rat", "vay", "vo", "tom", "kiem", "huong", "file", "lieu",
  // English
  "the", "this", "that", "these", "those", "your", "you", "he", "she", "they", "it", "we", "there", "here", "last", "next",
  "week", "homework", "class", "score", "scores", "thank", "thanks", "please", "hello", "hi", "yes", "no", "so", "not",
  "nothing", "all", "today", "tonight", "tomorrow", "his", "her", "their", "for", "in", "on", "at", "by", "if", "when", "after",
  "before", "once", "sorry", "good", "great", "well", "dear", "teacher", "lessons", "plan", "stats", "results", "only", "still",
  "already", "as", "of", "and", "or", "to", "from", "missing", "handed", "due", "has", "have", "is", "are", "was", "were",
]);

type Corpus = { raw: string; classes: Set<string>; dates: Set<string>; times: Set<string>; weekdays: Set<string>; numbers: Set<string>; words: Set<string> };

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

/** Every checked kind of token in `text`; `strip` gives the text without them, so later kinds do not see them again. */
function tokens(text: string): Omit<Corpus, "raw" | "words"> & { urls: string[]; rest: string; names: { word: string; start: boolean }[] } {
  const urls = [...text.matchAll(URL_RE)].map((m) => m[0].replace(/[.,;:!?]+$/u, ""));
  // Capitalised words are read on the original text (folding loses the case), without links and weekdays.
  const plain = text.replace(URL_RE, " ").replace(WEEKDAY_ORIGINAL_RE, " ");
  const names = [...plain.matchAll(WORD_RE)].map((m) => ({ word: foldVi(m[0]), start: startsSentence(plain, m.index) }));
  let t = ` ${foldVi(text.replace(URL_RE, " "))} `;
  const classes = new Set([...t.matchAll(CLASS_RE)].map((m) => m[0].replace(/\s+/gu, "")));
  t = t.replace(CLASS_RE, " ");
  const dates = new Set([...t.matchAll(DATE_RE)].map((m) => dateKey(m[1] as string, m[2] as string, m[3])));
  t = t.replace(DATE_RE, " ");
  const times = new Set([...t.matchAll(TIME_RE)].map(timeKey));
  t = t.replace(TIME_RE, " ");
  const weekdays = new Set([...t.matchAll(WEEKDAY_RE)].map((m) => (m[2] !== undefined ? "7" : (WEEKDAY_WORDS[(m[1] ?? m[3]) as string] ?? "?"))));
  t = t.replace(WEEKDAY_RE, " ");
  const numbers = new Set([...t.matchAll(NUMBER_RE)].map((m) => num(m[0])));
  return { urls, names, classes, dates, times, weekdays, numbers, rest: t };
}

/** What the reply may draw on: the facts, the tool's plain answer made from them, and his own name. */
function corpusOf(facts: unknown, said: string, self: string): Corpus {
  const raw = [JSON.stringify(facts), said, self].join("\n");
  const t = tokens(raw);
  const folded = foldVi(raw);
  // Every number anywhere in the corpus (also those inside its dates and times) may be written on its own.
  const numbers = new Set([...t.numbers, ...[...folded.matchAll(NUMBER_RE)].map((m) => num(m[0]))]);
  const words = new Set(folded.split(/[^\p{L}\p{N}]+/u).filter((w) => w !== ""));
  return { raw, classes: t.classes, dates: t.dates, times: t.times, weekdays: t.weekdays, numbers, words };
}

// --- statuses and promises -------------------------------------------------------------------------------------------------

/** The kinds of homework a clause names (folded text), keyed as the facts name them (`kind`, folded). */
const KIND_WORDS: [RegExp, string][] = [
  [/\bworkbook\b|\bwb\b/u, "workbook"],
  [/\bk\s?12\b|\btak12\b/u, "k12"],
  [/\bshadowing\b|\bshadow\b/u, "shadowing"],
  [/\btom tat\b|\bsummary\b/u, "summary"],
  [/\bvo ghi\b|\bnotebook\b/u, "notebook"],
  [/\bbo tro\b|\bsupplementary\b/u, "supplementary work"],
  [/\bkiem tra\b|\btests?\b/u, "test"],
];

type Status = "missing" | "handed" | "late" | "extended";

/**
 * What a clause says about the work (folded text, "missing" read first and taken out, so "chưa nộp" and "not handed in"
 * are never read as handed in). "Late" is read on the text with its diacritics too: folded, "muộn" (late) is "muốn" (want).
 */
const STATUS_WORDS: { status: Status; re: RegExp; original?: RegExp }[] = [
  {
    status: "missing",
    re: /\bcon thieu\b|\bthieu\b|\bchua nop\b|\bchua lam\b|\bchua gui\b|\bmissing\b|\bnot (?:yet )?(?:handed|submitted|turned)\b|\bhas(?:n't| not)(?: yet)? (?:handed|submitted|turned)\b|\bstill (?:has|needs) to\b|\boutstanding\b/gu,
  },
  { status: "late", re: /\bnop muon\b|\blate\b/gu, original: /muộn|trễ/u },
  { status: "extended", re: /\bgia han\b|\bextended\b|\bextension\b/gu },
  { status: "handed", re: /\bda nop\b|\bnop (?:\S+ ){0,3}roi\b|\bnop xong\b|\bnop du\b|\bda gui bai\b|\bda lam xong\b|\bhanded in\b|\bhas handed\b|\bsubmitted\b|\bturned in\b|\bdone\b/gu },
];

/**
 * Words that promise or allow something (folded): only the person in charge decides those, so a reply may say them only
 * when the facts (or the template made from them) already do.
 */
const PROMISE_RE =
  /\bcho phep\b|\bgia han\b|\bhua\b|\bse cho\b|\b(?:co|thay|em|minh|trung tam) se\b|\bduoc nop muon\b|\bnop muon (?:duoc|cung duoc)\b|\bnop bu\b|\bkhong sao\b|\bwill\b|\bwon't\b|\b(?:i'll|we'll|she'll|he'll)\b|\ballow\w*\b|\bpromis\w*\b|\bpermi\w*\b|\bextend\w*\b|\bextension\b|\bexempt\w*\b|\b(?:can|may) (?:still )?(?:hand|submit|turn)\b|\bno problem\b/gu;

/** Little words a clause that only lists kinds may hold ("và K12 ạ", "and the Summary"). */
const LIST_FILLER = new Set(["da", "vang", "va", "and", "ca", "voi", "a", "nhe", "nua", "them", "cung", "the", "bai", "phan", "also", "too", "con", "cua", "of"]);

type FactAssignment = { kind: string; status: string; extended: boolean };

/** The assignments the facts hold (`assignments: [{ kind, status, extended? }]`), or undefined when they hold none. */
function assignmentsOf(facts: unknown): FactAssignment[] | undefined {
  const list = typeof facts === "object" && facts !== null ? (facts as { assignments?: unknown }).assignments : undefined;
  if (!Array.isArray(list)) return undefined;
  return list.flatMap((x) => {
    const a = x as { kind?: unknown; status?: unknown; extended?: unknown };
    return typeof a.kind === "string" && typeof a.status === "string" ? [{ kind: foldVi(a.kind), status: a.status, extended: a.extended === true }] : [];
  });
}

const holds: Record<Status, (a: FactAssignment) => boolean> = {
  missing: (a) => a.status === "missing",
  handed: (a) => a.status.startsWith("handed in"),
  late: (a) => a.status === "handed in late",
  extended: (a) => a.extended,
};

type Clause = { kinds: Set<string>; statuses: Map<Status, string>; bare: boolean };

/** One clause of the reply: the kinds it names, what it says about them, and whether it only lists kinds. */
function clauseOf(original: string): Clause {
  let t = ` ${foldVi(original)} `;
  const kinds = new Set<string>();
  for (const [re, kind] of KIND_WORDS) if (re.test(t)) kinds.add(kind);
  const statuses = new Map<Status, string>();
  for (const s of STATUS_WORDS) {
    const m = [...t.matchAll(s.re)];
    if (m.length > 0) statuses.set(s.status, m[0]?.[0] ?? s.status);
    else if (s.original?.test(original.toLowerCase())) statuses.set(s.status, s.status);
    t = t.replace(s.re, " ");
  }
  let rest = t;
  for (const [re] of KIND_WORDS) rest = rest.replace(new RegExp(re.source, "gu"), " ");
  const bare = kinds.size > 0 && statuses.size === 0 && rest.split(/[^\p{L}\p{N}']+/u).every((w) => w === "" || LIST_FILLER.has(w));
  return { kinds, statuses, bare };
}

/**
 * Why the reply states a status the facts do not hold for the work it names, or undefined. Each clause (cut at sentence
 * marks and commas) is read on its own: a status word must hold for every kind the clause names, or, when it names none,
 * for every assignment of the facts. Clauses that only list kinds join the next clause that says something ("Workbook, K12
 * đã nộp"), or the one just before ("đã nộp Workbook, và K12"). Facts without assignments allow a status only in the words
 * the facts or the template use.
 */
function statusUngrounded(reply: string, facts: unknown, corpusFolded: string): string | undefined {
  const all = assignmentsOf(facts);
  const clauses = reply.split(/[.;!?\n]|,(?!\s*\d)/u).map(clauseOf);
  // Bare lists before a clause with a status join it; bare lists right after one join it too.
  let carried = new Set<string>();
  let last: Clause | undefined;
  for (const c of clauses) {
    if (c.statuses.size === 0) {
      if (c.bare && last !== undefined) for (const k of c.kinds) last.kinds.add(k);
      else if (c.bare) for (const k of c.kinds) carried.add(k);
      else {
        carried = new Set();
        last = undefined;
      }
      continue;
    }
    for (const k of carried) c.kinds.add(k);
    carried = new Set();
    last = c;
  }
  for (const c of clauses) {
    if (c.statuses.size === 0) continue;
    if (all === undefined) {
      for (const [s, words] of c.statuses) if (!hasWords(corpusFolded, foldVi(words))) return `status ${s}`;
      continue;
    }
    for (const k of c.kinds) if (!all.some((a) => a.kind === k)) return `status of ${k}`;
    const targets = c.kinds.size > 0 ? all.filter((a) => c.kinds.has(a.kind)) : all;
    if (targets.length === 0) return `status ${[...c.statuses.keys()].join("+")}`;
    for (const s of c.statuses.keys()) if (!targets.every(holds[s])) return `status ${s}`;
  }
  return undefined;
}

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
 * Why `reply` states something the facts do not hold, or undefined when every number, date, time, weekday, class, link and
 * capitalised word (a person's name) in it appears in the facts or the plain answer (compared folded), every status it gives a
 * piece of work (handed in, missing, late, extended) is the status the facts give it, and it promises or allows nothing the
 * facts do not. Strict on purpose: a false alarm only means the plain answer is sent.
 */
export function ungrounded(reply: string, facts: unknown, said: string, self: string): string | undefined {
  const c = corpusOf(facts, said, self);
  const r = tokens(reply);
  for (const u of r.urls) if (!c.raw.includes(u)) return `link ${u}`;
  for (const x of r.classes) if (!c.classes.has(x)) return `class ${x}`;
  for (const x of r.dates) if (!c.dates.has(x)) return `date ${x}`;
  for (const x of r.times) if (!c.times.has(x)) return `time ${x}`;
  for (const x of r.weekdays) if (!c.weekdays.has(x)) return `weekday ${x}`;
  for (const x of r.numbers) if (!c.numbers.has(x)) return `number ${x}`;
  for (const { word, start } of r.names) {
    if (c.words.has(word) || PROPER.has(word) || (start && SENTENCE_START.has(word))) continue;
    return `name ${word}`;
  }
  const folded = foldVi(c.raw);
  return statusUngrounded(reply, facts, folded) ?? promiseUngrounded(reply, folded);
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
  return i.facts === undefined ? unsupported(i.reply, i.heard, i.said) : ungrounded(i.reply, i.facts, i.said, i.self);
}
