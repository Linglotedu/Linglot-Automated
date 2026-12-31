import type { Lang } from "@linglot/core";

/** Where an answer sits on the normalised page, in fractions of its width and height (0–1, top-left origin). */
export type Box = { x: number; y: number; w: number; h: number };

/**
 * One item of an answer key: the accepted answers (several when the key allows variants), or `excluded` (not counted).
 * `open`: the answers are samples ("students' own answers"): another answer right in meaning and grammar is right too.
 */
export type KeyItem = {
  exercise: string;
  item: string;
  answers: string[];
  points?: number;
  note?: string;
  excluded?: boolean;
  open?: boolean;
  /** Only in a key Vinh solved himself: he is not sure of the answer (marked with it all the same, and the teachers are told), or has none. */
  unsure?: boolean;
  /** Only in such a key: the teacher who corrected the item. */
  fixedBy?: string;
  /** What the page lacks to solve the item. */
  lacks?: Lack;
};

/** What a page may lack: the reading text, the recording, a picture, the question itself. */
export type Lack = "text" | "recording" | "picture" | "question";

/** `solved`: a provisional key Vinh made himself (`solved-keys.ts`), never one a teacher approved. */
export type KeyState = "draft" | "approved" | "replaced" | "solved";

/** The key of one book page, one version of it (feature design §5.1: stored by book + page + exercise). */
export type AnswerKey = {
  id: string;
  bookId: string;
  page: number;
  version: number;
  state: KeyState;
  items: KeyItem[];
  fromMediaHash?: string;
  draftedBy: string;
  draftedAt: Date;
  approvedBy?: string;
  approvedAt?: Date;
  /** The version this one was fixed from. */
  replacesId?: string;
};

/**
 * What the vision step read for one item. `confidence` is 0–1; an empty answer read with confidence is a blank. `other`: the
 * second reading when the writing could be two things. `said`: the student was asked and this is what they said.
 */
export type ExtractedAnswer = { exercise: string; item: string; answer: string; confidence: number; box?: Box; other?: string; said?: boolean };

export type Verdict = "right" | "wrong" | "unsure" | "excluded";

/**
 * One graded item. `key` is the answer shown beside a wrong item (the key's first answer, or the GV's). `doubt`: he decided it
 * without being sure; it counts like any other, and only the teachers are told (BS-7). `unsure` is what he has nothing to decide by, and
 * is not counted. `by` names the teacher who decided the item and `bot` keeps the bot's own verdict; both absent while the verdict is the
 * bot's. `unclear`: the writing could not be read surely and the student can tell, `other`: the second reading; `said`: the answer is
 * what the student told Vinh when asked.
 */
export type Graded = {
  exercise: string;
  item: string;
  answer: string;
  verdict: Verdict;
  box?: Box;
  key?: string;
  confidence?: number;
  doubt?: boolean;
  by?: string;
  bot?: Verdict;
  unclear?: boolean;
  other?: string;
  said?: boolean;
  /** Right but for the spelling of a word the exercise is not about: that word as it should be, written beside the tick. */
  fix?: string;
};

/** What a model said of an answer that is not, word for word, the key's (`judge.ts` of the grading feature). */
export type Judged = { verdict: "right" | "wrong"; fix?: string };

/** A reading below this confidence is a doubt (the setting `grading.unsureBelow` replaces it). */
const UNSURE_BELOW = 0.8;

/** A score rounded to 0.1, halves up (8.64 → 8.6, 7.78 → 7.8, 8.25 → 8.3). */
export function roundTenth(x: number): number {
  if (!Number.isFinite(x)) throw new RangeError(`Not a score: ${x}`);
  // toFixed removes binary noise first, so a value meant to be exactly half a tenth rounds up.
  return Math.round(Number((x * 10).toFixed(9))) / 10;
}

/** A score as people write it: "8,5" in Vietnamese, "8.5" in English; one decimal at most. */
export function formatScore(x: number, lang: Lang): string {
  const s = String(roundTenth(x));
  return lang === "vi" ? s.replace(".", ",") : s;
}

const QUOTES: Record<string, string> = { "‘": "'", "’": "'", "‚": "'", "′": "'", "“": '"', "”": '"', "„": '"', "″": '"', "`": "'" };

/**
 * An answer as it is compared: NFC, lower case, curly quotes made straight, spaces collapsed (none before punctuation),
 * enclosing quotes and final punctuation removed. Spelling is untouched.
 */
export function normalizeAnswer(s: string): string {
  let t = s.normalize("NFC").toLowerCase().replace(/[‘’‚′“”„″`]/g, (c) => QUOTES[c] ?? c);
  t = t.replace(/\s+/g, " ").replace(/ ([.,!?;:])/g, "$1").trim();
  for (let prev = ""; prev !== t; ) {
    prev = t;
    t = t.replace(/[.!?,;:…]+$/u, "").trim();
    const q = /^(['"])(.*)\1$/s.exec(t);
    if (q) t = (q[2] ?? "").trim();
  }
  return t;
}

/**
 * The exercises of one page with names of their own. A page often counts from 1 again under each heading (Vocabulary 1, Listening 1);
 * read as "1" twice, the answers of one were marked with the key of the other. The second gets "1 phần 2". An exercise given in two
 * pieces (its two columns) has other items in each and stays one.
 */
export function distinctExercises<T extends { exercise: string; items: readonly { item: string }[] }>(exercises: readonly T[]): T[] {
  const seen = new Map<string, Set<string>[]>();
  return exercises.map((ex) => {
    const name = normalizeLabel(ex.exercise);
    const parts = seen.get(name) ?? [];
    seen.set(name, parts);
    const items = ex.items.map((i) => normalizeLabel(i.item));
    let n = parts.findIndex((had) => !items.some((i) => had.has(i)));
    if (n < 0) n = parts.push(new Set()) - 1;
    for (const i of items) parts[n]?.add(i);
    return n === 0 ? ex : { ...ex, exercise: `${ex.exercise.trim()} phần ${n + 1}` };
  });
}

/** An exercise or item label as it is matched ("Bài 2" and "2", "Câu 3." and "3" are the same). */
export function normalizeLabel(s: string): string {
  return s
    .normalize("NFC")
    .toLowerCase()
    .replace(/^(bài|bai|exercise|ex\.?|câu|cau|item|question|q\.?)\s*/u, "")
    .replace(/[.):]+$/, "")
    .trim();
}

/** Restricted Damerau–Levenshtein distance (a swap of two neighbouring letters counts as one). */
export function editDistance(a: string, b: string): number {
  const w = b.length + 1;
  const d = new Array<number>((a.length + 1) * w).fill(0);
  const at = (i: number, j: number): number => d[i * w + j] ?? 0;
  for (let i = 0; i <= a.length; i++) d[i * w] = i;
  for (let j = 0; j <= b.length; j++) d[j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(at(i - 1, j) + 1, at(i, j - 1) + 1, at(i - 1, j - 1) + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, at(i - 2, j - 2) + 1);
      d[i * w + j] = v;
    }
  }
  return at(a.length, b.length);
}

/**
 * What was read of a piece of writing and the word it may be, a letter apart: one taken for another ("sang", "sung"), one left out or written
 * twice as children do ("writen", "untill"), or one too many that is no such slip ("gardoen", where a stroke from the line above runs through).
 */
export function oneLetterApart(read: string, word: string): "another" | "missing" | "extra" | undefined {
  const [x, y] = [normalizeAnswer(read), normalizeAnswer(word)];
  if (editDistance(x, y) !== 1) return undefined;
  if (x.length === y.length) return "another";
  const doubled = (): boolean => [...x].some((c, i) => c === x[i - 1] && x.slice(0, i) + x.slice(i + 1) === y);
  return x.length < y.length || doubled() ? "missing" : "extra";
}

/** The answer of a box that is to be ticked, and of one that is not (`exercise-solve.v1.md`, `page-read.v1.md`). */
export const TICK = "✓";
const NOT_TICKED = "empty";
const TICKED = /^(?:✓|✔|√|☑|☒|v|x|×|\/|tick|ticked|yes)$/iu;
/** The answer of a sentence that is wrong, where each is marked right (✓) or wrong (✗). */
const CROSS = "✗";
const CROSSED = /^(?:✗|✘|☒|x|×)$/iu;
/** Nothing but a mark: it says that a sentence is right or wrong, never how it should be. */
const MARK = /^[✓✔√✗✘]$/u;

/** "sing → sung", "steal – stolen", "3 = large": the word or number that was given, as a child copies it into an exercise book, before the answer. */
const GIVEN = /^(?:.*?(?:→|⇒|➔|➜|[-=–—]+\s?>)|(?:\d+|\p{L}[\p{L}' ]*\p{L})(?:\s*=+|\s+[-–—:]+|[-–—:]+(?=\s)))\s*(?=\S)/su;

/** Choices by their letters: "B", "b, c", "B and C"; `joined`: also "BC". Undefined when anything else stands there. */
const lettersOf = (s: string, joined = false): string[] | undefined => {
  const parts = s.toLowerCase().replace(/(?<!\p{L})(?:and|và)(?!\p{L})/gu, " ").split(/[\s,;./&+()-]+/u).filter((x) => x !== "");
  const letters = joined && parts.length === 1 ? [...(parts[0] ?? "")] : parts;
  return letters.length > 0 && letters.every((x) => /^[a-z]$/u.test(x)) ? letters : undefined;
};
/** Where several choices are right the order they are written in says nothing; a key that is not in the order of the alphabet asks for an order. */
const sameLetters = (answer: string, key: string): boolean => {
  const want = lettersOf(key) ?? [];
  const said = want.length < 2 ? [] : (lettersOf(answer, true) ?? []);
  const anyOrder = [...want].sort().join() === want.join();
  return want.length > 1 && (anyOrder ? [...said].sort() : said).join() === want.join();
};

export const wordsOf = (s: string): string[] => normalizeAnswer(s).split(/[^\p{L}\p{N}']+/u).filter((w) => w !== "");
/** The words of `part` stand in `whole`, side by side. */
const holds = (whole: readonly string[], part: readonly string[]): boolean => part.length > 0 && whole.some((_, i) => part.every((w, j) => whole[i + j] === w));

/**
 * True when `answer` is one of the accepted answers. With `strictSpelling` (the default rule, Q-17) only an exact match
 * after `normalizeAnswer` counts; without it, one letter wrong, missing, extra or swapped is allowed in an accepted
 * answer of five letters or more. A box is ticked with whatever the program or the pen gives, a cross too; where sentences are marked
 * right or wrong (`boxes` false) a cross is no tick. On a sheet of their own children write more than the gap: what was given stands before
 * the answer ("sing → sung"), or more of the printed sentence around it, which the key has in full ("have you taken back" for "taken back").
 */
export function matchesKey(answer: string, accepted: readonly string[], o: { strictSpelling: boolean; boxes?: boolean }): boolean {
  if (isAccepted(answer, accepted, o)) return true;
  const alone = answer.replace(GIVEN, "");
  if (alone !== answer && matchesKey(alone, accepted, o)) return true;
  const [said, known] = [wordsOf(answer), accepted.map(wordsOf)];
  return known.some((full) => holds(full, said) && known.some((gap) => gap.length < full.length && holds(said, gap)));
}

function isAccepted(answer: string, accepted: readonly string[], o: { strictSpelling: boolean; boxes?: boolean }): boolean {
  const sign = answer.trim();
  if (accepted.includes(TICK) && TICKED.test(sign) && (o.boxes !== false || !CROSSED.test(sign))) return true;
  if (accepted.includes(CROSS) && CROSSED.test(sign)) return true;
  // A box left empty, or a right sentence among wrong ones left as it is.
  if (accepted.includes(NOT_TICKED) && ["", NOT_TICKED].includes(sign.toLowerCase())) return true;
  const a = normalizeAnswer(answer);
  if (a === "") return false;
  return accepted.some((k) => {
    const n = normalizeAnswer(k);
    if (n === a || sameLetters(answer, k)) return true;
    return !o.strictSpelling && n.length >= 5 && editDistance(a, n) <= 1;
  });
}

/** Letters where the key has letters: right or wrong is a fact, however the question is marked. */
const isChoice = (answer: string, answers: readonly string[]): boolean => (lettersOf(answer) !== undefined || /^[A-H]{2,4}$/u.test(answer.trim())) && answers.some((k) => lettersOf(k) !== undefined);

/**
 * True when a model has to say whether this answer will do: it is not what the key says, and more than a mark or a choice. Where boxes are ticked
 * or sentences marked, the key is a fact.
 */
export const needsJudge = (k: Pick<KeyItem, "open" | "answers">, answer: string): boolean =>
  normalizeAnswer(answer) !== "" && !MARK.test(answer.trim()) && k.answers.length > 0 && (k.open === true || !k.answers.some((x) => x === NOT_TICKED || MARK.test(x)))
  && !isChoice(answer, k.answers) && !matchesKey(answer, k.answers, { strictSpelling: true });

/**
 * The score of graded items: 10 × right ÷ (right + wrong), rounded to 0.1. Unsure and excluded items are left out,
 * so an unsure item never lowers the score. `graded` is right + wrong. With none graded there is no score (`undefined`,
 * never 0): work nobody could grade is never given a number.
 */
export function scoreOf(items: readonly Graded[]): { score: number | undefined; right: number; graded: number } {
  const right = items.filter((i) => i.verdict === "right").length;
  const graded = right + items.filter((i) => i.verdict === "wrong").length;
  return { score: graded === 0 ? undefined : roundTenth((10 * right) / graded), right, graded };
}

/** One question of a page, whichever way its exercise and number were written. */
export const labelKey = (x: { exercise: string; item: string }): string => `${normalizeLabel(x.exercise)}\u0000${normalizeLabel(x.item)}`;

/**
 * One answer to a question the key has in parts: "5: Are you going" where the key says 5a "Are", 5b "going". It is cut by a sign between the
 * pieces, by its words where every part is one word, or into two where the key bears it out; else it is the part's it fits, or the first's.
 */
function inParts(parts: readonly KeyItem[], a: ExtractedAnswer): ExtractedAnswer[] {
  const right = (s: string, n: number): boolean => matchesKey(s, parts[n]?.answers ?? [], { strictSpelling: true });
  const whole = parts.findIndex((_, n) => right(a.answer, n));
  const words = a.answer.trim().split(/\s+/u);
  const signs = a.answer.split(/\s*(?:[;/|…]|\.{2,}|\s[-–]\s|,\s)\s*/u).filter((s) => s.trim() !== "");
  const single = parts.every((k) => k.answers.some((x) => !/\s/u.test(x.trim())));
  const halves = parts.length !== 2 ? [] : words.slice(1).map((_, n) => [words.slice(0, n + 1).join(" "), words.slice(n + 1).join(" ")]);
  const cut = signs.length === parts.length ? signs : words.length === parts.length && single ? words : halves.find((h) => h.every(right)) ?? halves.find((h) => h.some(right));
  if (whole >= 0 || cut === undefined) return [{ ...a, item: parts[Math.max(0, whole)]!.item }];
  const letters = cut.reduce((n, s) => n + s.length, 0);
  let from = 0;
  return cut.map((answer, n) => {
    const share = answer.length / letters;
    const box = a.box === undefined ? {} : { box: { ...a.box, x: a.box.x + from * a.box.w, w: share * a.box.w } };
    from += share;
    return { exercise: a.exercise, item: parts[n]!.item, answer, confidence: a.confidence, ...box };
  });
}

/** "vocabulary" and "1" of "vocabulary 1"; "1", and the second "1" of a page (`distinctExercises`), have the number alone. */
const headAndNumber = (exercise: string): string[] => /^(.*?)\s*(\d+)$/u.exec(normalizeLabel(exercise).replace(/ phần \d+$/u, ""))?.slice(1) ?? ["", ""];
/** So many more right answers tell which of two exercises with the same number was read: of eight letters two are right by chance. */
const TELLS = 3;

/**
 * What the key calls the exercises that a reading names by their number alone, or that the key does: read as "1", all of "vocabulary 1" went
 * unmarked. A page may have that number under several headings, with a key or without: the answers tell which one it is, and where they do not,
 * as many as were read are taken one after the other when there are just as many. Else the name stays, and nothing of it is marked.
 */
export function keyNames(items: readonly KeyItem[], answers: readonly Pick<ExtractedAnswer, "exercise" | "item" | "answer">[]): Map<string, string> {
  const same = (a: string, b: string): boolean => normalizeLabel(a) === normalizeLabel(b);
  const [read, known] = [[...new Set(answers.map((a) => a.exercise))], [...new Set(items.map((k) => k.exercise))]];
  const [strange, free] = [read.filter((r) => !known.some((k) => same(k, r))), known.filter((k) => !read.some((r) => same(k, r)))];
  const pairs = strange.flatMap((r) => free.flatMap((k) => {
    const [[head, number], [h, n]] = [headAndNumber(r), headAndNumber(k)];
    if (number === "" || n !== number || (h !== "" && head !== "")) return [];
    const [own, its] = [answers.filter((a) => a.exercise === r), items.filter((i) => i.exercise === k)];
    const met = own.flatMap((a) => its.filter((i) => same(i.item, a.item)).map((i) => matchesKey(a.answer, i.answers, { strictSpelling: true })));
    const right = met.filter(Boolean).length;
    // Something in it is right, or it has the very same questions.
    return right > 0 || (met.length === own.length && met.length === its.length) ? [{ r, k, number, right }] : [];
  }));
  const names = new Map<string, string>();
  const open = (): typeof pairs => pairs.filter((p) => !names.has(p.r) && ![...names.values()].includes(p.k));
  for (let p; (p = open().find((x) => x.right >= TELLS && open().every((y) => y === x || (y.r !== x.r && y.k !== x.k) || x.right - y.right >= TELLS))) !== undefined; ) names.set(p.r, p.k);
  for (const number of new Set(open().map((p) => p.number))) {
    // All that has this number, also what fits nothing: a pupil who left a question out and has the rest wrong is no pair with the exercise it is.
    const [rs, ks] = [strange, free].map((all) => all.filter((x) => headAndNumber(x)[1] === number && !names.has(x) && ![...names.values()].includes(x))) as [string[], string[]];
    const pairsLeft = open();
    if (rs.length === ks.length) rs.forEach((r, i) => pairsLeft.some((p) => p.r === r && p.k === ks[i]) && names.set(r, ks[i] as string));
  }
  return names;
}

/** The answers under the names and numbers the key has: one written beside "5" where it says "5a" and "5b" is taken for those. */
export function byKeyNumbers(items: readonly KeyItem[], given: readonly ExtractedAnswer[]): ExtractedAnswer[] {
  const names = keyNames(items, given);
  const answers = names.size === 0 ? given : given.map((a) => ({ ...a, exercise: names.get(a.exercise) ?? a.exercise }));
  const known = new Set(items.map(labelKey));
  const read = new Set(answers.map(labelKey));
  return answers.flatMap((a) => {
    const [exercise, item] = [normalizeLabel(a.exercise), normalizeLabel(a.item)];
    if (known.has(labelKey(a)) || !/^\d+$/u.test(item)) return [a];
    const parts = items.filter((k) => normalizeLabel(k.exercise) === exercise && new RegExp(`^${item}[a-z]$`, "u").test(normalizeLabel(k.item)));
    return parts.length === 0 || parts.some((k) => read.has(labelKey(k))) ? [a] : inParts(parts, a);
  });
}

/** The exercises something is written in. */
export const exercisesBegun = (answers: readonly ExtractedAnswer[]): Set<string> => new Set(answers.filter((a) => normalizeAnswer(a.answer) !== "").map((a) => normalizeLabel(a.exercise)));

/**
 * Grades one page's answers against its key, in code (a model never scores). Every answer is decided, right or wrong by `matchesKey`, a
 * blank wrong; an answer that is not the key's takes the verdict `judge` gives (a model that read it beside the question, beforehand), and
 * without one it is wrong, or to an open question right and a doubt. What he is not sure of is decided the likelier way and marked `doubt`: of two readings the one that is the right
 * answer (a student rarely writes the key by chance, a reader easily drops a word); an answer in which the judge saw no clear mistake is
 * right; an item not seen in an exercise that was begun is a gap; and what his own unsure answer says. `unsure`, and not counted, is
 * only what there is nothing to decide by: no answer known, an exercise of which nothing was seen (`begun`: the exercises something is
 * written in, when another photo shows a part of them), or an item not seen while a photo of the work could not be read (`lost`): it may
 * stand there. Answers for items not in the key are ignored.
 */
export function scoreItems(
  key: Pick<AnswerKey, "items">,
  answers: readonly ExtractedAnswer[],
  o: { strictSpelling: boolean; unsureBelow?: number; judge?: (i: { exercise: string; item: string; answer: string }) => Judged | undefined; begun?: ReadonlySet<string>; lost?: boolean },
): { items: Graded[]; score: number | undefined; right: number; graded: number } {
  const unsureBelow = o.unsureBelow ?? UNSURE_BELOW;
  const read = new Map<string, ExtractedAnswer>();
  for (const a of answers) {
    const k = labelKey(a);
    // Two readings of one item: the surer one counts.
    const prev = read.get(k);
    if (prev === undefined || a.confidence > prev.confidence) read.set(k, a);
  }
  // In an exercise of boxes to tick an empty box is an answer, not a gap left open.
  const ticking = new Set(answers.filter((a) => a.answer.trim() !== "" && TICKED.test(a.answer.trim()) && !/^(?:x|yes)$/iu.test(a.answer.trim())).map((a) => normalizeLabel(a.exercise)));
  const notBoxes = new Set(key.items.filter((k) => !k.answers.some((x) => x === TICK || x === NOT_TICKED)).map((k) => normalizeLabel(k.exercise)));
  const begun = o.begun ?? exercisesBegun(answers);
  const items = key.items.map((ki): Graded => {
    const a = read.get(labelKey(ki));
    const g: Graded = { exercise: ki.exercise, item: ki.item, answer: a?.answer ?? "", verdict: "unsure" };
    if (ki.answers[0] !== undefined && ki.answers[0] !== NOT_TICKED) g.key = ki.answers[0];
    if (a?.box !== undefined) g.box = a.box;
    if (a !== undefined) g.confidence = a.confidence;
    if (a?.said === true) g.said = true;
    if (ki.excluded === true) return { ...g, verdict: "excluded" };
    const right = (s: string): boolean => matchesKey(s, ki.answers, { ...o, boxes: !notBoxes.has(normalizeLabel(ki.exercise)) });
    if (a === undefined) return begun.has(normalizeLabel(ki.exercise)) && o.lost !== true ? { ...g, verdict: right("") ? "right" : "wrong", doubt: true } : g;
    // Without an answer of his own he can only tell a gap.
    const answered = normalizeAnswer(a.answer) !== "" || ticking.has(normalizeLabel(ki.exercise));
    if (ki.unsure === true && ki.answers.length === 0 && answered) return g;
    let doubt = ki.unsure === true && answered;
    if (a.confidence < unsureBelow) {
      const other = a.other !== undefined && normalizeAnswer(a.other) !== normalizeAnswer(a.answer) ? a.other : undefined;
      const fits = (s: string): boolean => right(s) || (needsJudge(ki, s) && o.judge?.({ exercise: ki.exercise, item: ki.item, answer: s })?.verdict === "right");
      const turned = other !== undefined && !fits(a.answer) && fits(other);
      if (turned) g.answer = other;
      if (other !== undefined) g.other = turned ? a.answer : other;
      // Of two mistakes it does not matter which one it is, nor could the student settle anything by saying so.
      const matters = other === undefined || fits(g.answer);
      if (matters) g.unclear = true;
      doubt ||= matters || (ki.open === true && needsJudge(ki, g.answer));
    }
    if (right(g.answer)) g.verdict = "right";
    else if (needsJudge(ki, g.answer)) {
      const said = o.judge?.({ exercise: ki.exercise, item: ki.item, answer: g.answer });
      g.verdict = said?.verdict ?? (ki.open === true ? "right" : "wrong");
      if (said?.fix !== undefined) g.fix = said.fix;
      doubt ||= said === undefined && ki.open === true;
    } else g.verdict = "wrong";
    if (doubt) g.doubt = true;
    return g;
  });
  return { items, ...scoreOf(items) };
}
