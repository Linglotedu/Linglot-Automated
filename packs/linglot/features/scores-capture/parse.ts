import { z } from "zod";
import { foldVi } from "@linglot/core";
import { DEFAULT_THRESHOLDS, matchStudent } from "../../src/matching.js";
import type { StudentRecord } from "../../src/students.js";

/** The kinds a GV or TA types scores for: a number (Workbook /10, shadowing, summary /100) or a K12 result "18/20". */
export const ENTER_KINDS = ["workbook", "k12", "shadowing", "summary"] as const;
export type EnterKind = (typeof ENTER_KINDS)[number];

/** One "name score" pair as typed. */
export type Entry = { name: string; value?: number; correct?: number; assigned?: number };

/** What the fast tier may return for scores the rules could not split (prompt scores-parse). */
export const typedScoresSchema = z.object({
  entries: z
    .array(
      z.object({
        name: z.string().min(1).max(100),
        score: z.number().min(0).max(1000).optional(),
        correct: z.number().int().min(0).max(1000).optional(),
        assigned: z.number().int().min(1).max(1000).optional(),
      }),
    )
    .max(60),
});

const ENTRY = /^(?<name>.*?\p{L}.*?)\s*[:=–-]?\s*(?<num>\d+(?:[.,]\d+)?)(?:\s*\/\s*(?<of>\d+))?\s*(?:điểm|đ)?\s*\.?$/u;

/**
 * Splits "Minh 95, An 80" (or one per line, or with ";") into entries. A decimal comma ("9,5") is kept: only a comma
 * followed by a letter separates two entries. `bad` lists the pieces that are not a name and a number.
 */
export function parseEntries(text: string): { entries: Entry[]; bad: string[] } {
  const entries: Entry[] = [];
  const bad: string[] = [];
  for (const raw of text.split(/\s*[;\n]\s*|,\s*(?=\p{L})/u)) {
    const piece = raw.trim().replace(/[,.]$/u, "").trim();
    if (piece === "") continue;
    const m = ENTRY.exec(piece);
    const name = m?.groups?.name?.trim().replace(/[:=–-]$/u, "").trim();
    if (!m?.groups || !name) {
      bad.push(piece);
      continue;
    }
    const num = Number((m.groups.num as string).replace(",", "."));
    if (m.groups.of !== undefined) {
      if (!Number.isInteger(num)) {
        bad.push(piece);
        continue;
      }
      entries.push({ name, correct: num, assigned: Number(m.groups.of) });
    } else entries.push({ name, value: num });
  }
  return { entries, bad };
}

/** The score of an entry for the kind, or the reason it cannot be one. Nothing is converted between scales. */
export function scoreFor(kind: EnterKind, e: Entry): { ok: true; value?: number; correct?: number; assigned?: number } | { ok: false } {
  if (kind === "k12") {
    if (e.correct === undefined || e.assigned === undefined || e.assigned <= 0 || e.correct > e.assigned * 2) return { ok: false };
    return { ok: true, correct: e.correct, assigned: e.assigned };
  }
  const max = kind === "workbook" ? 10 : 100;
  // "8/10" for a Workbook (or "95/100" for shadowing) is the same number; any other "x/y" is not guessed.
  const v = e.value ?? (e.assigned === max ? e.correct : undefined);
  if (v === undefined || v < 0 || v > max) return { ok: false };
  return { ok: true, value: v };
}

const foldTokens = (s: string): string[] => foldVi(s).split(/[^\p{L}\p{N}]+/u).filter((t) => t !== "");

/**
 * The student of the class a typed name means. A full name, or the end of a name only one student has ("Minh", "Văn
 * Minh"), is found (the read-back shows the full name before anything is saved). Two students the name could be, or
 * none, are asked: never guessed.
 */
export function resolveName(name: string, roster: StudentRecord[]): { ok: true; student: StudentRecord } | { ok: false; options: StudentRecord[] } {
  const m = matchStudent(name, roster.map((s) => ({ id: s.id, name: s.name })));
  const best = m.id === undefined ? undefined : roster.find((s) => s.id === m.id);
  if (best && m.score >= DEFAULT_THRESHOLDS.apply) return { ok: true, student: best };
  const typed = foldTokens(name);
  const tails = roster.filter((s) => {
    const full = foldTokens(s.name);
    return typed.length > 0 && typed.length <= full.length && typed.every((t, i) => full[full.length - typed.length + i] === t);
  });
  if (tails.length === 1) return { ok: true, student: tails[0] as StudentRecord };
  if (tails.length > 1) return { ok: false, options: tails };
  const close = [m.id, ...m.alternatives.map((a) => a.id)].flatMap((id) => roster.filter((s) => s.id === id));
  return { ok: false, options: close };
}

/** True when every word of `part` appears in `text` (folded): a value the fast tier returns must be the person's own. */
export function appearsIn(part: string, text: string): boolean {
  const words = new Set(foldTokens(text));
  const want = foldTokens(part);
  return want.length > 0 && want.every((w) => words.has(w));
}
