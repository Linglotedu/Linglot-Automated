import { foldVi, normalizeVi } from "@linglot/core";

/** Telling whether two texts say the same thing, by the words that carry their meaning. */

const FILLER = new Set(
  ("a ah oi da vang em anh chi co thay ban minh vinh nhe nha voi giup cho la thi ma va cua o the nay kia do di roi duoc khong ko chua " +
    "co cac nhung mot cai viec lam xin muon can phai cung se dang da neu khi tu gio luon the please you your the a an to for of and is it can i me my vinh").split(" "),
);

/** The words of a text that carry its meaning, folded. */
export const contentWords = (text: string): string[] => [...new Set(foldVi(text).split(/[^\p{L}\p{N}.:]+/u).filter((w) => w !== "" && !FILLER.has(w)))];

/** How much two texts say the same, 0 to 1 (shared words over all words). */
export function likeness(a: string, b: string): number {
  const x = contentWords(a);
  const y = new Set(contentWords(b));
  if (x.length === 0 || y.size === 0) return foldVi(a).trim() === foldVi(b).trim() ? 1 : 0;
  return (2 * x.filter((w) => y.has(w)).length) / (x.length + y.size);
}
/** From here two wishes are one entry. */
export const SAME = 0.65;

/** Folds one code point the way foldVi does (the whole string is folded the same way, code point by code point). */
const foldChar = (c: string): string => c.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gu, "d");

/**
 * The part of the original text that a regex group matched on its folded form (`m` from a pattern with the `d` flag), so a name
 * keeps its diacritics. NFC, trimmed.
 */
export function cutOriginal(m: RegExpMatchArray, original: string, group = 1): string {
  const span = (m as RegExpMatchArray & { indices?: ([number, number] | undefined)[] }).indices?.[group];
  if (!span) return "";
  const text = normalizeVi(original);
  const offsets: number[] = [];
  let pos = 0;
  for (const ch of text) {
    for (let k = 0; k < foldChar(ch).length; k++) offsets.push(pos);
    pos += ch.length;
  }
  offsets.push(text.length);
  return text.slice(offsets[span[0]] ?? text.length, offsets[span[1]] ?? text.length).trim();
}
