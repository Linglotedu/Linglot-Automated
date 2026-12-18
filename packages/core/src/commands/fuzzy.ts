import { foldVi } from "../time/normalize-vi.js";

/**
 * Forgiving comparison of a typed command with a trigger phrase. Everything is folded first (no diacritics, lower case),
 * so a missing or wrong accent costs nothing. Two forms are compared and the better one counts:
 * - plain: punctuation dropped, repeated letters and spaces collapsed ("staaatus" = "status");
 * - typing residue removed as well: Telex and VNI leave a tone letter or digit in the word when the keyboard is off
 *   ("trangj thais", "tra5ng tha1i" = "trang thai"; "guwir" = "gui").
 * A typo costs one edit (a swapped pair of letters is one edit too), and two-word triggers match in either order.
 */

const VOWEL_OR_FINAL = /[aeiouyngchtpm]/u;

/** One folded word without its typing residue. Short words and class codes ("b1") keep their digits. */
function stripResidue(word: string): string {
  let w = word;
  // VNI: a tone digit inside or after the letters of a real word ("tra5ng", "tha1i"), never a code like "b1".
  if ((w.match(/\p{L}/gu)?.length ?? 0) >= 2) w = w.replace(/(?<=\p{L})[1-9]/gu, "");
  // Telex vowel marks: uw → u, ow → o, aw → a (the doubled aa, ee, oo, dd collapse later).
  w = w.replace(/([uoa])w/gu, "$1");
  // Telex: a trailing tone letter after a vowel or a final consonant ("trangj", "thais", "dax", "thuwr").
  if (w.length >= 3 && /[sfrxj]$/u.test(w) && VOWEL_OR_FINAL.test(w.at(-2) ?? "")) w = w.slice(0, -1);
  return w;
}

const collapse = (s: string): string => s.replace(/(\p{L})\1+/gu, "$1");

/** Folded, punctuation dropped, repeated letters and spaces collapsed. */
export function plainForm(s: string): string {
  return collapse(foldVi(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim());
}

/** `plainForm` with the typing residue of every word removed. */
export function residueForm(s: string): string {
  return collapse(foldVi(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").map(stripResidue).join(" "));
}

/**
 * The folded text with each word's typing residue removed but the punctuation kept, so a command's own pattern can be
 * tried on it ("guwir cacs nhoms thuwr nghieemj: ..." still has its colon). Only for recognising the command: a value
 * is never cut from this text.
 */
export function residueText(s: string): string {
  return foldVi(s).replace(/[\p{L}\p{N}]+/gu, (w) => collapse(stripResidue(w)));
}

/** Optimal string alignment distance: insertions, deletions, substitutions and adjacent swaps each cost one. */
export function editDistance(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  const d: number[][] = Array.from({ length: x.length + 1 }, (_, i) => Array.from({ length: y.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= x.length; i++) {
    for (let j = 1; j <= y.length; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
    }
  }
  return d[x.length]![y.length]!;
}

const ratio = (a: string, b: string): number => {
  const n = Math.max([...a].length, [...b].length);
  return n === 0 ? 1 : 1 - editDistance(a, b) / n;
};

/** How well the typed words cover the trigger's words, in any order; extra typed words lower it a little. */
function tokenScore(typed: string[], trigger: string[]): number {
  if (typed.length === 0 || trigger.length === 0) return 0;
  let sum = 0;
  for (const t of trigger) {
    const best = Math.max(...typed.map((w) => ratio(w, t)));
    sum += best >= 0.5 ? best : 0;
  }
  return (sum / trigger.length) * Math.sqrt(trigger.length / Math.max(typed.length, trigger.length));
}

function scoreForms(a: string, b: string): number {
  if (a === "" || b === "") return 0;
  const ta = a.split(" ");
  const tb = b.split(" ");
  let best = Math.max(ratio(a, b), tokenScore(ta, tb));
  if (tb.length === 2) best = Math.max(best, ratio(a, `${tb[1]} ${tb[0]}`));
  return best;
}

/** 0 (nothing alike) to 1 (the same command once folded and cleaned). */
export function similarity(typed: string, trigger: string): number {
  return Math.max(scoreForms(plainForm(typed), plainForm(trigger)), scoreForms(residueForm(typed), residueForm(trigger)));
}
