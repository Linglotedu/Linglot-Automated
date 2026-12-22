import { foldVi } from "../time/normalize-vi.js";
import { hasVietnamese, looksEnglish } from "./words.js";

/** The code half of the conversation: what is tidied in every reply, and the two things staff are never told by mistake. */


const MAX_REPLY = 1_800;

/** Zalo shows plain text: Markdown marks go; a reply written twice, once per language, keeps the reader's language only. */
export function tidy(raw: string, lang: "vi" | "en"): string {
  let text = raw.normalize("NFC").replace(/\*\*([^*\n]+)\*\*/gu, "$1").replace(/^#{1,4}\s+/gmu, "").replace(/[ \t]+\n/gu, "\n").replace(/\n{3,}/gu, "\n\n").trim();
  const whole = /^["“]([\s\S]*)["”]$/u.exec(text);
  if (whole && !/["“”]/u.test(whole[1]!)) text = whole[1]!.trim();
  const blocks = text.split(/\n\s*\n/u);
  const vi = blocks.filter((b) => hasVietnamese(b));
  const en = blocks.filter((b) => looksEnglish(b) && b.split(/\s+/u).length >= 4);
  if (vi.length > 0 && en.length > 0 && vi.length + en.length === blocks.length) text = (lang === "en" ? en : vi).join("\n\n");
  return text.length <= MAX_REPLY ? text : `${text.slice(0, MAX_REPLY).replace(/\s+\S*$/u, "")}…`;
}

const CLASS_RE = /\b(?:[abc][12]\.\d+|ie\s?\d+)\b/gu;
const SCORE_RE = /\b(\d{1,2}(?:[.,]\d)?)\s*(?:\/\s*10\b|diem\b)|\bdiem\s*(?:la|:)?\s*(\d{1,2}(?:[.,]\d)?)\b/gu;
const key = (n: string): string => String(Number(n.replace(",", ".")));

type StaffCorpus = {
  /** Everything he was shown this turn: the message, the earlier lines, the tools' results, the state. */
  seen: string;
  /** Real class codes of the centre may always be named. */
  knownClass: (code: string) => boolean;
  /** He looked at a photo: a score may be his own trial marking. */
  photos: boolean;
};

/** A class code or a score in `text` that nothing he was shown holds, or undefined. */
export function inventedForStaff(text: string, c: StaffCorpus): string | undefined {
  const seen = foldVi(c.seen);
  const classes = new Set([...seen.matchAll(CLASS_RE)].map((m) => m[0].replace(/\s+/gu, "")));
  const reply = foldVi(text);
  for (const m of reply.matchAll(CLASS_RE)) {
    const code = m[0].replace(/\s+/gu, "");
    if (!classes.has(code) && !c.knownClass(code.toUpperCase())) return `lớp ${code.toUpperCase()}`;
  }
  if (c.photos) return undefined;
  const numbers = new Set([...seen.matchAll(/\d+(?:[.,]\d+)?/gu)].map((m) => key(m[0])));
  for (const m of reply.matchAll(SCORE_RE)) {
    const n = (m[1] ?? m[2]) as string;
    if (!numbers.has(key(n))) return `điểm ${n}`;
  }
  return undefined;
}

/** The sentences of a reply, each with its end mark. */
export const sentencesOf = (text: string): string[] => text.match(/[^.!?…\n]+(?:\.(?=\d)[^.!?…\n]+)*[.!?…]*\n?/gu) ?? [text];

/** The reply without the sentences that state something invented or fail `honest`; empty when nothing is left. */
export function withoutInvented(text: string, c: StaffCorpus, honest: (sentence: string) => boolean = () => true): string {
  return sentencesOf(text).filter((s) => inventedForStaff(s, c) === undefined && honest(s)).join("").trim();
}
