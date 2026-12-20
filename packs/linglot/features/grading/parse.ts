/**
 * What a GV types to correct graded work, in either language: "Minh câu 3 đúng, câu 5 sai; An 8,5", "Minh bài 2 câu 3
 * đúng", "An câu 5 sai, đáp án là went", "cho An 8,5", "câu 3 đúng" (a reply to a page: the student is the page's), "B2.2:
 * …" to name the class. Each piece between commas, semicolons or new lines is read on its own with an anchored pattern, so
 * nothing backtracks over a long text; a text over `MAX_CORRECTION` characters, or a piece over `MAX_PIECE`, is refused.
 */

/** One item's verdict as the GV gives it, with the answer to show beside it when given ("đáp án là went"). */
export type ItemChange = { kind: "item"; exercise?: string; item: string; verdict: "right" | "wrong"; key?: string };
/** The GV's own score for the work (0–10). */
export type ScoreChange = { kind: "score"; score: number };
/** A whole exercise: it was set (what was left blank is wrong), or it was not (nothing of it counts). */
export type ExerciseChange = { kind: "exercise"; exercise: string; set: boolean };
export type Change = ItemChange | ScoreChange | ExerciseChange;
/** The changes for one student, as typed: `name` is absent when the text names nobody (a reply to a page). */
export type CorrectionEntry = { name?: string; changes: Change[] };
export type ParsedCorrections = { ok: true; classId?: string; entries: CorrectionEntry[] } | { ok: false; bad: string[] };

export const MAX_CORRECTION = 600;
const MAX_PIECE = 160;

/** A class code at the start ("B2.2: …"), folded. */
const CLASS_PREFIX = /^\s*([abc][12]\.\d{1,3}|ie\s?\d{1,3})\s*[:：]\s*/u;
const VERDICTS: Record<string, "right" | "wrong"> = { dung: "right", right: "right", correct: "right", sai: "wrong", wrong: "wrong", incorrect: "wrong" };
/** "[cho] [name] [bài 2] câu 3 đúng [rồi] [đáp án là went]". */
const ITEM =
  /^(?:(?:cho|give)\s+)?(?:(?<name>[^\d]{1,60}?)\s+)?(?:(?:bai|exercise|ex)\.?\s*(?<ex>\d{1,3}[a-z]?)\s*)?(?:cau|item|q)\.?\s*(?<item>\d{1,3}[a-h]?)\s+(?<verdict>dung|sai|right|wrong|correct|incorrect)(?:\s+(?:roi|nhe|nha|a|nhe em|em))*(?:\s+(?:dap an|answer|key)(?:\s+(?:dung\s+)?(?:la|is))?\s*:?\s*(?<key>\S.{0,59}))?$/u;
/** "[name] bài 3 có giao" / "bài 3 không giao". */
const EXERCISE =
  /^(?:(?<name>[^\d]{1,60}?)\s+)?(?:bai|exercise|ex)\.?\s*(?<ex>\d{1,3}[a-z]?)\s+(?:thi\s+)?(?<set>co giao|duoc giao|was set|khong giao|chua giao|khong tinh|not set)(?:\s+(?:roi|nhe|nha|a|em|dau|ma))*$/u;
/** "đáp án là went" after an item: the answer shown beside it. */
const KEY_ONLY = /^(?:dap an|answer|key)(?:\s+(?:dung\s+)?(?:la|is))?\s*:?\s*(?<key>\S.{0,59})$/u;
/** "[cho] [name] 8,5 [điểm]". */
const SCORE = /^(?:(?:cho|give)\s+)?(?:(?<name>[^\d]{1,60}?)\s+)?(?<score>\d{1,2}(?:[.,]\d{1,2})?)(?:\s*(?:diem|d|\/\s*10))?$/u;

/** One code point folded as `foldVi` folds it (lower case, no marks, đ → d), spaces kept. */
const foldChar = (c: string): string => c.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gu, "d");

/**
 * The text folded (lower case, no diacritics) one code point at a time, with where each folded character came from, so a
 * span of the folded text can be cut out of the original words (names and answers keep their diacritics).
 */
function foldKeep(text: string): { folded: string; at: number[] } {
  let folded = "";
  const at: number[] = [];
  let pos = 0;
  for (const ch of text) {
    const f = foldChar(ch);
    for (let k = 0; k < f.length; k++) at.push(pos);
    folded += f;
    pos += ch.length;
  }
  at.push(text.length);
  return { folded, at };
}

/** The pieces of a line: split at commas, semicolons and new lines, but not at a decimal comma ("8,5"). */
function piecesOf(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const decimal = c === "," && /\d/u.test(text[i - 1] ?? "") && /\d/u.test(text[i + 1] ?? "");
    if ((c === "," && !decimal) || c === ";" || c === "\n") {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out.map((p) => p.trim()).filter((p) => p !== "");
}

/** The original words of a named group of a match on the folded piece. */
function cut(piece: string, fk: { folded: string; at: number[] }, m: RegExpExecArray, name: string): string | undefined {
  const value = m.groups?.[name];
  if (value === undefined) return undefined;
  const start = (m.indices?.groups?.[name] ?? [0, 0])[0];
  const end = start + value.length;
  return piece.slice(fk.at[start] ?? 0, fk.at[end] ?? piece.length).trim();
}

const scoreOf = (s: string): number | undefined => {
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) && n >= 0 && n <= 10 ? n : undefined;
};

/** Reads a GV's corrections. All or nothing: one piece it cannot read refuses the whole text, so nothing is half applied. */
export function parseCorrections(raw: string): ParsedCorrections {
  const text = raw.normalize("NFC").trim();
  if (text.length === 0 || text.length > MAX_CORRECTION) return { ok: false, bad: [text.slice(0, 80)] };
  let body = text;
  let classId: string | undefined;
  const line = foldKeep(text);
  const prefix = CLASS_PREFIX.exec(line.folded);
  if (prefix) {
    classId = (prefix[1] ?? "").toUpperCase().replace(/\s+/gu, "");
    body = text.slice(line.at[prefix[0].length] ?? 0);
  }
  const entries: CorrectionEntry[] = [];
  const bad: string[] = [];
  const current = (): CorrectionEntry => {
    const last = entries.at(-1);
    if (last) return last;
    const e: CorrectionEntry = { changes: [] };
    entries.push(e);
    return e;
  };
  for (const piece of piecesOf(body)) {
    const clean = piece.replace(/[\s.!]+$/u, "");
    if (clean.length > MAX_PIECE) {
      bad.push(clean.slice(0, 80));
      continue;
    }
    const fk = foldKeep(clean);
    const f = fk.folded;
    const item = new RegExp(ITEM.source, "du").exec(f);
    if (item?.groups) {
      const name = cut(clean, fk, item, "name");
      const entry = name !== undefined && name !== "" ? (entries.push({ name, changes: [] }), entries.at(-1) as CorrectionEntry) : current();
      const change: ItemChange = { kind: "item", item: (item.groups.item ?? "").toLowerCase(), verdict: VERDICTS[item.groups.verdict ?? ""] ?? "wrong" };
      if (item.groups.ex !== undefined) change.exercise = item.groups.ex;
      const key = cut(clean, fk, item, "key");
      if (key !== undefined && key !== "") change.key = key;
      entry.changes.push(change);
      continue;
    }
    const whole = new RegExp(EXERCISE.source, "du").exec(f);
    if (whole?.groups?.ex !== undefined) {
      const name = cut(clean, fk, whole, "name");
      const entry = name !== undefined && name !== "" ? (entries.push({ name, changes: [] }), entries.at(-1) as CorrectionEntry) : current();
      entry.changes.push({ kind: "exercise", exercise: whole.groups.ex, set: /^(?:co|duoc|was)/u.test(whole.groups.set ?? "") });
      continue;
    }
    const key = new RegExp(KEY_ONLY.source, "du").exec(f);
    const last = entries.at(-1)?.changes.at(-1);
    if (key?.groups && last?.kind === "item" && last.key === undefined) {
      const k = cut(clean, fk, key, "key");
      if (k !== undefined && k !== "") {
        last.key = k;
        continue;
      }
    }
    const score = new RegExp(SCORE.source, "du").exec(f);
    const value = score?.groups?.score === undefined ? undefined : scoreOf(score.groups.score);
    if (score?.groups && value !== undefined) {
      const name = cut(clean, fk, score, "name");
      const entry = name !== undefined && name !== "" ? (entries.push({ name, changes: [] }), entries.at(-1) as CorrectionEntry) : current();
      entry.changes.push({ kind: "score", score: value });
      continue;
    }
    bad.push(clean);
  }
  if (bad.length > 0) return { ok: false, bad };
  const kept = entries.filter((e) => e.changes.length > 0);
  if (kept.length === 0) return { ok: false, bad: [text.slice(0, 80)] };
  return { ok: true, ...(classId !== undefined ? { classId } : {}), entries: kept };
}
