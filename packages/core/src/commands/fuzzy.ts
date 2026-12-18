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

/** A trigger word counts as present only when a typed word is at least this close to it. */
const WORD_MATCH = 0.75;

/**
 * Pairs the trigger words with typed words one to one (each typed word used at most once), best pairs first. Returns the
 * ratio of each trigger word's partner (0 when it has none).
 */
function pairUp(typed: string[], trigger: string[]): { word: string; partner: string | undefined; r: number }[] {
  const pairs: { t: number; w: number; r: number }[] = [];
  trigger.forEach((t, ti) => typed.forEach((w, wi) => pairs.push({ t: ti, w: wi, r: ratio(w, t) })));
  pairs.sort((a, b) => b.r - a.r);
  const usedT = new Set<number>();
  const usedW = new Set<number>();
  const out = trigger.map((word) => ({ word, partner: undefined as string | undefined, r: 0 }));
  for (const p of pairs) {
    if (usedT.has(p.t) || usedW.has(p.w)) continue;
    usedT.add(p.t);
    usedW.add(p.w);
    out[p.t] = { word: trigger[p.t]!, partner: typed[p.w], r: p.r };
  }
  return out;
}

/** How well the typed words cover the trigger's words, one to one, in any order; extra typed words lower it a little. */
function tokenScore(typed: string[], trigger: string[]): number {
  if (typed.length === 0 || trigger.length === 0) return 0;
  const sum = pairUp(typed, trigger).reduce((s, p) => s + (p.r >= WORD_MATCH ? p.r : 0), 0);
  return (sum / trigger.length) * Math.sqrt(trigger.length / Math.max(typed.length, trigger.length));
}

/**
 * A typed word that may stand for a trigger word in a guess that runs: the same word, or one typo (two for long words)
 * in a word of five letters or more that keeps its first letter. Short words must be exact, so "trai" is never "thai"
 * and "duong" is never "huong".
 */
function sameWord(typed: string, word: string): boolean {
  if (typed === word) return true;
  const n = [...word].length;
  if (n < 5 || typed[0] !== word[0]) return false;
  return editDistance(typed, word) <= (n >= 8 ? 2 : 1);
}

/** Every trigger word has its own typed word that stands for it, and no typed word is left over. */
function fullForms(a: string, b: string): boolean {
  if (a === "" || b === "") return false;
  const ta = a.split(" ");
  const tb = b.split(" ");
  if (ta.length !== tb.length) return false;
  return pairUp(ta, tb).every((p) => p.partner !== undefined && sameWord(p.partner, p.word));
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

/**
 * The similarity, and whether the typed text is the whole trigger (`full`): every trigger word is there, one to one,
 * exact or with one typo in a long word, and nothing else was typed. Only a `full` match may run on a guess.
 */
export function matchTrigger(typed: string, trigger: string): { score: number; full: boolean } {
  const full = fullForms(plainForm(typed), plainForm(trigger)) || fullForms(residueForm(typed), residueForm(trigger));
  return { score: similarity(typed, trigger), full };
}

/**
 * `residueText` with a map back to the folded original: for each word, where it sits in the cleaned text and in the
 * folded text. Used to take a value a pattern captured on the cleaned text from the original words instead.
 */
export function residueSegments(s: string): { folded: string; cleaned: string; words: { cs: number; ce: number; os: number; oe: number }[] } {
  const folded = foldVi(s);
  const words: { cs: number; ce: number; os: number; oe: number }[] = [];
  let cleaned = "";
  let last = 0;
  for (const m of folded.matchAll(/[\p{L}\p{N}]+/gu)) {
    cleaned += folded.slice(last, m.index);
    const w = collapse(stripResidue(m[0]));
    words.push({ cs: cleaned.length, ce: cleaned.length + w.length, os: m.index, oe: m.index + m[0].length });
    cleaned += w;
    last = m.index + m[0].length;
  }
  cleaned += folded.slice(last);
  return { folded, cleaned, words };
}
