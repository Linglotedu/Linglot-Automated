import { hasVietnamese, looksEnglish } from "./words.js";

/** The code half of the conversation: what is tidied in every reply. */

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

/** The sentences of a reply, each with its end mark. */
export const sentencesOf = (text: string): string[] => text.match(/[^.!?…\n]+(?:\.(?=\d)[^.!?…\n]+)*[.!?…]*\n?/gu) ?? [text];
