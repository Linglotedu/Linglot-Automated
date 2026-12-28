import { compactVi, foldVi, normalizeVi } from "@linglot/core";

export type RosterName = { id: string; name: string };
export type MatchThresholds = { /** At or above: applied without asking. */ apply: number; /** At or above (and below `apply`): ask a person. Below: no match. */ confirm: number };
export type Match = { id?: string; score: number; alternatives: { id: string; score: number }[] };

export const DEFAULT_THRESHOLDS: MatchThresholds = { apply: 0.9, confirm: 0.6 };

/** A short name written as the end of the full name ("Minh Hiền" for "Phạm Minh Hiền") that only one student has; also where the list has the short one. */
const UNIQUE_SUFFIX_SCORE = 0.92;
/** The given name alone ("Hiền"): never enough to apply, enough to ask. */
const UNIQUE_GIVEN_NAME_SCORE = 0.75;

const tokensOf = (s: string): string[] => foldVi(s).split(/[^\p{L}\p{N}]+/u).filter((t) => t !== "");

const nfcTokens = (s: string): string[] => normalizeVi(s).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t !== "");

/**
 * True when the two names read the same without diacritics but are written differently with them ("Minh Thu" and "Minh Thư",
 * "Ánh" and "Anh"): different children can differ only by a mark, so such a pair is never applied without asking.
 */
function differsOnlyByMarks(a: string, b: string): boolean {
  const ta = nfcTokens(a);
  const tb = nfcTokens(b);
  const onlyA = ta.filter((t) => !tb.includes(t));
  const onlyB = tb.filter((t) => !ta.includes(t));
  if (onlyA.some((x) => onlyB.some((y) => foldVi(x) === foldVi(y)))) return true;
  const ca = ta.join("");
  const cb = tb.join("");
  return ca !== cb && foldVi(ca) === foldVi(cb);
}

/**
 * `short` is `full` with words before the given name cut to their first consonants ("Ng Thu Trang", "Ph. T. Hoa"). Every family name
 * has a vowel, so one family name is never taken for another ("Hồ" for "Hoàng").
 */
export function cutShort(short: string, full: string): boolean {
  const [a, b] = [nfcTokens(short), nfcTokens(full)];
  const cut = (w: string, of: string): boolean => !/[aeiouy]/u.test(foldVi(w)) && foldVi(of).startsWith(foldVi(w));
  return a.length > 1 && a.length === b.length && a.join() !== b.join() && a.every((w, i) => w === b[i] || (i < a.length - 1 && cut(w, b[i] as string)));
}

/** Dice coefficient of the words of two names: 2 |A ∩ B| / (|A| + |B|), each word as often as it stands there: "Nguyên" is not all of "Nguyễn Nguyên". Word order does not matter. */
function wordSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const left = [...b];
  let common = 0;
  for (const t of a) {
    const at = left.indexOf(t);
    if (at < 0) continue;
    left.splice(at, 1);
    common++;
  }
  return (2 * common) / (a.length + b.length);
}

/** How many of the student's last words the candidate is ("Minh Hiền" or "MinhHiền" of "Phạm Minh Hiền" is 2); 0 when it is not the end of the name. */
function tailLength(full: string[], cand: string[], compact: string): number {
  if (cand.length < full.length && cand.every((t, i) => full[full.length - cand.length + i] === t)) return cand.length;
  for (let k = 1; k < full.length; k++) if (full.slice(-k).join("") === compact) return k;
  return 0;
}

/**
 * How well a name from a group title (or a sheet) matches the students of a class. The score of a student is the highest of:
 * the similarity of the folded names word by word, 1 when the compact forms are equal ("NaUy" = "Na Uy"), and a bonus when the
 * candidate is the end of the student's name (given name, or middle and given name) and no other student's name ends the same way,
 * or the student's name as listed, two words or more, is the end of the candidate ("Nhật Hào" of "Trần Nhật Hào"; the longest such name),
 * or one is the other cut short (`cutShort`).
 * Two students tied at the top make the match ambiguous: the score is held below `apply`, so a person decides.
 * `id` is set when the score reaches `confirm`.
 */
/** The highest score a doubtful match may have: close to apply, but always strictly below it. */
const belowApply = (th: MatchThresholds): number => Math.min(th.apply - 0.01, Math.max(th.apply - 0.05, th.confirm));

export function matchStudent(candidate: string, roster: RosterName[], th: MatchThresholds = DEFAULT_THRESHOLDS): Match {
  const ct = tokensOf(candidate);
  const compact = compactVi(candidate);
  if (ct.length === 0 || roster.length === 0) return { score: 0, alternatives: [] };

  const rows = roster.map((r) => ({ r, tokens: tokensOf(r.name) }));
  const sharing = rows.filter((x) => tailLength(x.tokens, ct, compact) > 0).length;
  const ends = rows.filter((x) => x.tokens.length > 1 && tailLength(ct, x.tokens, compactVi(x.r.name)) > 0);
  const meant = ends.filter((x) => !ends.some((y) => y.tokens.length > x.tokens.length));
  const scored = rows
    .map(({ r, tokens }) => {
      let score = wordSimilarity(ct, tokens);
      if (compact !== "" && compactVi(r.name) === compact) score = 1;
      const tail = tailLength(tokens, ct, compact);
      if (sharing === 1 && tail > 0) score = Math.max(score, tail === 1 ? UNIQUE_GIVEN_NAME_SCORE : UNIQUE_SUFFIX_SCORE);
      if ((meant.length === 1 && meant[0]?.r === r) || cutShort(candidate, r.name) || cutShort(r.name, candidate)) score = Math.max(score, UNIQUE_SUFFIX_SCORE);
      if (differsOnlyByMarks(candidate, r.name)) score = Math.min(score, belowApply(th));
      return { id: r.id, score };
    })
    .sort((a, b) => b.score - a.score);

  const best = scored[0] as { id: string; score: number };
  const second = scored[1];
  let score = best.score;
  if (second && second.score >= best.score - 1e-9 && best.score >= th.confirm) score = Math.min(score, belowApply(th));
  const alternatives = scored.slice(1).filter((s) => s.score >= th.confirm).slice(0, 3);
  return { ...(score >= th.confirm ? { id: best.id } : {}), score, alternatives };
}

const STUDENT_WORD = "bạn|ban|em|con|bé|be|cháu|chau|học sinh|hoc sinh|học viên|hoc vien|hs|student";
const STUDENT_WORDS = new RegExp(`^(?:${STUDENT_WORD})\\s+(?=\\S)`, "iu");
/** A student's name without what people put before it ("bạn An", "em Minh" → "An", "Minh"), NFC. */
export function bareStudentName(typed: string): string {
  const t = typed.normalize("NFC").replace(/\s+/gu, " ").trim();
  // "Con" and "Em" may themselves be the start of a name typed alone: only the word before another one is dropped.
  return t.replace(STUDENT_WORDS, "").trim();
}

/**
 * The students a message speaks of by name, however it is typed: the whole name, or the last two words of it or more ("Thu Trang", which may be
 * two children). A longer name in the same place wins.
 */
export function namedIn<S extends RosterName>(text: string, roster: readonly S[]): S[] {
  const words = foldTokens(text);
  const hits = roster.flatMap((s) => {
    const name = foldTokens(s.name);
    for (let n = name.length; n > 1; n--) {
      const at = words.findIndex((_, i) => name.slice(-n).every((w, j) => words[i + j] === w));
      if (at >= 0) return [{ s, at, n }];
    }
    return [];
  });
  return hits.filter((h) => !hits.some((o) => o.n > h.n && o.at <= h.at && o.at + o.n >= h.at + h.n)).map((h) => h.s);
}

const givenOf = (s: RosterName): string => nfcTokens(s.name).at(-1) ?? "";
/** Where a given name stands alone, with the word for a student before it (group 1) if there is one. */
const givenAt = (text: string, given: string): RegExpExecArray[] =>
  given === "" ? [] : [...normalizeVi(text).matchAll(new RegExp(`(?<![\\p{L}\\d])((?:${STUDENT_WORD})\\s+)?(${given})(?![\\p{L}\\d])`, "giu"))];

/** The students of one class a message names by the given name alone ("Nam", "bạn nam"), when only one there has it. */
export function givenIn<S extends RosterName>(text: string, roster: readonly S[]): S[] {
  return roster.filter((s) => roster.filter((o) => givenOf(o) === givenOf(s)).length === 1
    && givenAt(text, givenOf(s)).some((m) => m[1] !== undefined || /^\p{Lu}/u.test(m[2] ?? "")));
}

/** Whether a text speaks of any of these students: by name, or as "bạn Nam", "em Nam" (which of two Nams does not matter here). */
export const speaksOf = (text: string, roster: readonly RosterName[]): boolean =>
  namedIn(text, roster).length > 0 || roster.some((s) => givenAt(text, givenOf(s)).some((m) => m[1] !== undefined));

/** One letter wrong, missing, too many, or two swapped ("Mnih", "Mih" for "Minh"). */
function oneSlip(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [ra, rb] = [a.slice(i), b.slice(i)];
  return ra.slice(1) === rb.slice(1) || ra.slice(1) === rb || ra === rb.slice(1) || (ra.length > 1 && ra[0] === rb[1] && ra[1] === rb[0] && ra.slice(2) === rb.slice(2));
}

/** The students whose name ends as typed when one slip per word is allowed (words of two letters or fewer must be exact). */
export function almostNamed<S extends RosterName>(typed: string, roster: S[]): S[] {
  const t = foldTokens(typed);
  return t.length === 0 ? [] : roster.filter((s) => {
    const full = foldTokens(s.name);
    return t.length <= full.length && t.every((w, i) => { const f = full[full.length - t.length + i] as string; return w === f || (w.length > 2 && f.length > 2 && oneSlip(w, f)); });
  });
}

/** "Vy" and "Vi", "Thy" and "Thi", "Quý" and "Quí": one name in two spellings. */
const sameSound = (w: string): string => w.replace(/^(qu|[^aeiou]+)y$/u, "$1i");

const foldTokens = (s: string): string[] => foldVi(s).split(/[^\p{L}\p{N}]+/u).filter((t) => t !== "");

/**
 * The student of the class a typed name means. A full name, or the end of a name only one student has ("Minh", "Văn
 * Minh"), is found (a read-back shows the full name before anything changes). Two students the name could be, or
 * none, are asked: never guessed.
 */
export function resolveName<S extends RosterName>(name: string, roster: S[]): { ok: true; student: S } | { ok: false; options: S[] } {
  const m = matchStudent(name, roster.map((s) => ({ id: s.id, name: s.name })));
  const best = m.id === undefined ? undefined : roster.find((s) => s.id === m.id);
  if (best && m.score >= DEFAULT_THRESHOLDS.apply) return { ok: true, student: best };
  const typed = foldTokens(name);
  const tails = roster.filter((s) => {
    const full = foldTokens(s.name);
    return typed.length > 0 && typed.length <= full.length && typed.every((t, i) => full[full.length - typed.length + i] === t);
  });
  if (tails.length === 1) return { ok: true, student: tails[0] as S };
  if (tails.length > 1) return { ok: false, options: tails };
  // Either may be the end of the other: "Thảo Vi" of "Hồ Thảo Vy", or "Hồ Thảo Vi" where the list has only "Thảo Vy".
  const alike = roster.filter((s) => {
    const full = foldTokens(s.name);
    const n = Math.min(typed.length, full.length);
    return n > 1 && typed.slice(-n).map(sameSound).join(" ") === full.slice(-n).map(sameSound).join(" ");
  });
  if (alike.length === 1) return { ok: true, student: alike[0] as S };
  const close = [m.id, ...m.alternatives.map((a) => a.id)].flatMap((id) => roster.filter((s) => s.id === id));
  return { ok: false, options: close };
}
