/**
 * The markers that split change notes and release bodies into Vietnamese and English. They count only as whole lines,
 * so a note that quotes a marker inside a sentence is never split there. One parser for CI (scripts/repo-checks),
 * the release notes and the dashboard's update notes. No imports: scripts compile this file on its own.
 */
export const VI_MARKER = "<!-- vi -->";
export const EN_MARKER = "<!-- en -->";

const lineIndex = (lines: string[], marker: string, from = 0): number => {
  for (let i = from; i < lines.length; i++) if (lines[i]!.trim() === marker) return i;
  return -1;
};

/** A change note's Vietnamese and English parts (`<!-- en -->` line between them); without the line, Vietnamese only. */
export function splitNoteBody(body: string): { vi: string; en?: string } {
  const lines = body.split(/\r?\n/);
  const at = lineIndex(lines, EN_MARKER);
  if (at < 0) return { vi: body.trim() };
  return { vi: lines.slice(0, at).join("\n").trim(), en: lines.slice(at + 1).join("\n").trim() };
}

/**
 * A text holding a marked release body: the head (the launcher writes "Bản <v>: " on the line of the `<!-- vi -->`
 * marker, as the body's first line is that marker), the Vietnamese part and the English part (after the first
 * `<!-- en -->` line below it). undefined when either marker is missing: the text then shows as it is.
 */
export function splitReleaseBody(text: string): { head: string; vi: string; en: string } | undefined {
  const lines = text.split(/\r?\n/);
  const first = lines[0]?.trimEnd() ?? "";
  // The vi marker is the first line itself, or ends it after a head without code quotes ("Bản 2026.12.20-7: ").
  if (!first.endsWith(VI_MARKER) || first.slice(0, -VI_MARKER.length).includes("`")) return undefined;
  const en = lineIndex(lines, EN_MARKER, 1);
  if (en < 0) return undefined;
  return { head: first.slice(0, -VI_MARKER.length), vi: lines.slice(1, en).join("\n").trim(), en: lines.slice(en + 1).join("\n").trim() };
}
