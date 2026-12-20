import { foldVi } from "@linglot/core";
import type { KeyItem } from "../../src/domain/scoring.js";

/** An exercise header inside a typed key ("bài 2:", "exercise 2:", "ex 2:"), on folded text. */
const EXERCISE_HEAD = /(?:^|[;,]\s*|\s)(?:bai|exercise|ex\.?)\s*([0-9]{1,3}[a-z]?)\s*[:.)-]\s*/gu;
/** An item number with a mark after it ("1.", "2)") where the answers are typed without commas. */
const MARKED_ITEM = /(?:^|\s)([0-9]{1,3}[a-h]?)[.)]\s+/gu;
/** One piece "3 has gone/has been" (or "3. went", "3) went", "3: went"). */
const PIECE = /^([0-9]{1,3}[a-h]?)\s*(?:[.):-]\s*|\s+)(\S.*)$/u;

const QUOTES = /^[\s"'“”‘’«»]+|[\s"'“”‘’«»]+$/gu;

/** An answer as typed, without the quotes around it and a full stop at the end ("‘has gone’." → "has gone"). */
export function cleanAnswer(s: string): string {
  return s.normalize("NFC").replace(QUOTES, "").replace(/[.;,]+$/u, "").replace(QUOTES, "").trim();
}

/** Accepted answers typed as "has gone / has been" (one item may have several). */
export function answersOf(s: string): string[] {
  return [...new Set(s.split("/").map(cleanAnswer).filter((a) => a !== ""))];
}

/** Where each item starts in one exercise's text: commas split items when there are any, else marked numbers ("1. went 2. saw"). */
function piecesOf(text: string): string[] {
  const t = text.trim();
  if (t === "") return [];
  if (/[,;]/u.test(t)) return t.split(/[,;]/u).map((p) => p.trim()).filter((p) => p !== "");
  const starts = [...foldVi(t).matchAll(MARKED_ITEM)].map((m) => (m.index ?? 0) + (m[0].length - m[0].trimStart().length));
  if (starts.length <= 1) return [t];
  // The folded text keeps the original's length here (one folded char per typed char, after NFC), so offsets carry over.
  return starts.map((s, i) => t.slice(s, starts[i + 1] ?? t.length).trim());
}

/**
 * A key typed by a teacher: "1 went, 2 saw/seen" for `exercise`, or several exercises "bài 1: 1 went, 2 saw; bài 2: 1 a".
 * Returns the items in order and the pieces that could not be read (each must start with an item number); an exercise
 * that is never named leaves its items in `bad`, since a key is never filed under a guessed exercise.
 */
export function parseTypedKey(body: string, exercise?: string): { items: KeyItem[]; bad: string[] } {
  const text = body.normalize("NFC").replace(/\s+/gu, " ").trim();
  const folded = foldVi(text);
  const heads = [...folded.matchAll(EXERCISE_HEAD)];
  const segments: { exercise: string | undefined; text: string }[] = [];
  const firstAt = heads[0]?.index ?? text.length;
  if (text.slice(0, firstAt).trim() !== "") segments.push({ exercise, text: text.slice(0, firstAt) });
  heads.forEach((h, i) => {
    const start = (h.index ?? 0) + h[0].length;
    segments.push({ exercise: h[1], text: text.slice(start, heads[i + 1]?.index ?? text.length) });
  });
  const items: KeyItem[] = [];
  const bad: string[] = [];
  const seen = new Set<string>();
  for (const seg of segments) {
    for (const piece of piecesOf(seg.text)) {
      const m = PIECE.exec(piece);
      const answers = m ? answersOf(m[2] as string) : [];
      if (!m || answers.length === 0 || seg.exercise === undefined) {
        bad.push(piece);
        continue;
      }
      const label = `${seg.exercise}\u0000${(m[1] as string).toLowerCase()}`;
      if (seen.has(label)) {
        bad.push(piece);
        continue;
      }
      seen.add(label);
      items.push({ exercise: seg.exercise, item: (m[1] as string).toLowerCase(), answers });
    }
  }
  return { items, bad };
}

/** Trailing politeness after a book's name ("sách B2 nhé ạ"), dropped. */
const TRAILING = /(?:\s+(?:nhe|nha|nhen|a|ha|nhe a|giup em|giup minh|please|thanks|thank you))+\s*[.!]*$/u;

/** A book named in a command, without the particles after it ("B2 nhé" → "B2"). */
export function bookName(s: string): string {
  const t = s.normalize("NFC").trim();
  const m = TRAILING.exec(foldVi(t));
  return (m ? t.slice(0, m.index) : t).replace(/[.!?,]+$/u, "").trim();
}
