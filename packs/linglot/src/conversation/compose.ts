import { z } from "zod";
import { foldVi, toneFor, type AiClient, type Bi, type PersonaSettings, type ToneAudience } from "@linglot/core";

/** The prompt file (`prompts/compose.v1.md`) the writer tier reads. */
export const COMPOSE_PROMPT = "compose";
/** A composed reply longer than this is not used (a family reply is a few lines). */
const MAX_REPLY = 1200;

const replySchema = z.object({ vi: z.string().min(1).max(MAX_REPLY), en: z.string().min(1).max(MAX_REPLY) });

export type ComposeInput = {
  /** What a tool returned: the only things the reply may state. */
  facts: Record<string, unknown>;
  /** Who reads the reply (decides the tone and the forms of address). */
  audience: ToneAudience;
  /** The person's question, when known: context for the wording only, never a source of facts. */
  question?: string;
  /** The same answer rendered from the same facts by a template: the reply when the writer is off, fails or invents. */
  template: Bi;
  /** The feature the AI call is booked to. */
  feature: string;
  /** The reader's Zalo id, for a staff member's own title. */
  zaloId?: string;
};

export type ComposerDeps = {
  ai: Pick<AiClient, "extract">;
  persona: () => PersonaSettings;
  log?: { warn(obj: Record<string, unknown>, msg?: string): void };
};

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
  "rat", "vo", "tom", "kiem", "huong", "file", "lieu",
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

/** What the reply may draw on: the facts, the template rendered from them, and the persona's own name. */
function corpusOf(facts: unknown, template: Bi, persona: PersonaSettings): Corpus {
  const raw = [JSON.stringify(facts), template.vi, template.en, persona.name].join("\n");
  const t = tokens(raw);
  const folded = foldVi(raw);
  // Every number anywhere in the corpus (also those inside its dates and times) may be written on its own.
  const numbers = new Set([...t.numbers, ...[...folded.matchAll(NUMBER_RE)].map((m) => num(m[0]))]);
  const words = new Set(folded.split(/[^\p{L}\p{N}]+/u).filter((w) => w !== ""));
  return { raw, classes: t.classes, dates: t.dates, times: t.times, weekdays: t.weekdays, numbers, words };
}

/**
 * Why `reply` states something the facts do not hold, or undefined when every number, date, time, weekday, class, link and
 * capitalised word (a person's name) in it appears in the facts or the template (compared folded). Strict on purpose: a
 * false alarm only means the template is used.
 */
export function ungrounded(reply: string, facts: unknown, template: Bi, persona: PersonaSettings): string | undefined {
  const c = corpusOf(facts, template, persona);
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
  return undefined;
}

// --- the composer ----------------------------------------------------------------------------------------------------------

/**
 * Writes a reply to a family from a tool's facts (scenarios §0.4, §11.6; plan decision 8). The writer tier phrases it in the
 * reader's tone (`toneFor`) from the facts as JSON; then the check: every number, date, time, class, link and name in the
 * reply must appear in the facts. Otherwise, and whenever the AI is off, over budget or fails, the template rendered from
 * the same facts is the reply. The check, not the prompt, is the guarantee against an invented fact.
 */
export class Composer {
  constructor(private readonly d: ComposerDeps) {}

  async compose(input: ComposeInput): Promise<Bi> {
    const persona = this.d.persona();
    const system = [
      toneFor(input.audience, persona, input.zaloId),
      "Write the reply in Vietnamese (vi) and in English (en), saying the same thing in both.",
    ].join("\n");
    const text = [
      `FACTS:\n${JSON.stringify(input.facts, null, 2)}`,
      `TEMPLATE REPLY (vi):\n${input.template.vi}`,
      ...(input.question !== undefined && input.question.trim() !== "" ? [`QUESTION (context only, not a source of facts):\n${input.question}`] : []),
    ].join("\n\n");
    let out: Bi;
    try {
      out = await this.d.ai.extract(replySchema, { text, system }, { tier: "writer", feature: input.feature, prompt: COMPOSE_PROMPT });
    } catch (err) {
      this.d.log?.warn({ feature: input.feature, err: err instanceof Error ? err.message : String(err) }, "composer: writer unavailable, template used");
      return input.template;
    }
    const reply = { vi: out.vi.normalize("NFC").trim(), en: out.en.normalize("NFC").trim() };
    const why = ungrounded(reply.vi, input.facts, input.template, persona) ?? ungrounded(reply.en, input.facts, input.template, persona);
    if (why !== undefined) {
      this.d.log?.warn({ feature: input.feature, why }, "composer: reply states something not in the facts, template used");
      return input.template;
    }
    return reply;
  }
}
