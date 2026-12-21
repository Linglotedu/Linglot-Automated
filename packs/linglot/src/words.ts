import { foldVi } from "@linglot/core";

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
