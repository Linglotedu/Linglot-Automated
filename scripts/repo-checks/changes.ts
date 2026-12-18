export const NOTE_KINDS = ["feature", "fix", "content", "core", "internal"] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

const NOTE_PATH = /^changes\/\d{4}-\d{2}-\d{2}-[a-z0-9]+(-[a-z0-9]+)*\.md$/;
const NOTE_REQUIRED_UNDER = ["packages/", "apps/", "packs/", "installer/"];

/** True when the push touches shipped code but adds no valid `changes/YYYY-MM-DD-<slug>.md`. */
export function missingChangeNote(changedPaths: string[], addedNotes: string[]): boolean {
  const touchesCode = changedPaths.some((path) => NOTE_REQUIRED_UNDER.some((dir) => path.startsWith(dir)));
  return touchesCode && !addedNotes.some((path) => NOTE_PATH.test(path));
}

export type Note = { kind: NoteKind; body: string };

/**
 * The line that starts a note's English part (the Vietnamese comes first). Explicit, so a paragraph break inside
 * either language never splits it, and an HTML comment, so GitHub does not show it.
 */
export const EN_MARKER = "<!-- en -->";
/** The line that starts the Vietnamese part of a release body (written by release-notes.ts). */
export const VI_MARKER = "<!-- vi -->";

/** A note's Vietnamese and English parts; a note without the marker is Vietnamese only. */
export function splitNoteBody(body: string): { vi: string; en?: string } {
  const lines = body.split(/\r?\n/);
  const at = lines.findIndex((l) => l.trim() === EN_MARKER);
  if (at < 0) return { vi: body.trim() };
  return { vi: lines.slice(0, at).join("\n").trim(), en: lines.slice(at + 1).join("\n").trim() };
}

export function parseNote(text: string): Note {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text.replace(/^﻿/, ""));
  if (!match) throw new Error("change note: missing front matter (--- kind: ... ---)");
  const kind = /^kind:\s*(\S+)\s*$/m.exec(match[1] ?? "")?.[1];
  if (!kind || !(NOTE_KINDS as readonly string[]).includes(kind)) {
    throw new Error(`change note: kind must be one of ${NOTE_KINDS.join(", ")} (got ${kind ?? "nothing"})`);
  }
  const body = (match[2] ?? "").trim();
  if (!body) throw new Error("change note: the body is empty");
  return { kind: kind as NoteKind, body };
}
