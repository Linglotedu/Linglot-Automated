import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { EN_MARKER, parseNote, splitNoteBody, VI_MARKER, type Note, type NoteKind } from "./repo-checks/changes.js";

/** Section headings of the release body, in the order they appear ("Thay đổi lõi" first: Tri reads those first). */
export const HEADINGS: Record<NoteKind, string> = {
  core: "Thay đổi lõi",
  feature: "Tính năng mới",
  fix: "Sửa lỗi",
  content: "Nội dung và mặc định",
  internal: "Nội bộ",
};

/** The same headings in English, for the English part of the release body. */
export const HEADINGS_EN: Record<NoteKind, string> = {
  core: "Core changes",
  feature: "New features",
  fix: "Fixes",
  content: "Content and defaults",
  internal: "Internal",
};

const ORDER: NoteKind[] = ["core", "feature", "fix", "content", "internal"];

function sections(notes: { kind: NoteKind; text: string }[], headings: Record<NoteKind, string>): string {
  const out: string[] = [];
  for (const kind of ORDER) {
    const own = notes.filter((n) => n.kind === kind);
    if (own.length > 0) out.push(`## ${headings[kind]}\n\n${own.map((n) => n.text).join("\n\n")}`);
  }
  return `${out.join("\n\n")}\n`;
}

/**
 * The release body: notes grouped by kind, empty groups left out. Notes are written Vietnamese, a `<!-- en -->` line,
 * then English; when any note has English, the body is the Vietnamese part under `<!-- vi -->` and the English part
 * under `<!-- en -->`, each with its own headings, so the dashboard shows each reader one language without guessing.
 */
export function renderNotes(notes: Note[]): string {
  if (notes.length === 0) return "Không có ghi chú thay đổi cho bản này.\n";
  const parts = notes.map((n) => ({ kind: n.kind, ...splitNoteBody(n.body) }));
  const vi = sections(parts.map((p) => ({ kind: p.kind, text: p.vi })), HEADINGS);
  const withEn = parts.filter((p): p is typeof p & { en: string } => p.en !== undefined && p.en !== "");
  if (withEn.length === 0) return vi;
  return `${VI_MARKER}\n${vi}${EN_MARKER}\n${sections(withEn.map((p) => ({ kind: p.kind, text: p.en })), HEADINGS_EN)}`;
}

/** Change notes added after `sinceTag` (all of history when there is none), oldest first. */
export function notesSince(sinceTag: string | undefined): Note[] {
  const range = sinceTag ? [`${sinceTag}..HEAD`] : [];
  const files = execFileSync("git", ["-c", "core.quotePath=false", "log", "--diff-filter=A", "--name-only", "--format=", "--reverse", ...range, "--", "changes/*.md"], { encoding: "utf8" })
    .split("\n")
    .filter((p) => p !== "" && basename(p) !== "README.md");
  return [...new Set(files)].flatMap((p) => {
    try {
      return [parseNote(readFileSync(p, "utf8"))];
    } catch {
      return []; // CI already refuses malformed notes; a deleted file has nothing to read
    }
  });
}

/** `node dist/scripts/scripts/release-notes.js <out.md>`: writes the notes since the nearest `v*` tag. */
if (process.argv[1] !== undefined && /release-notes\.js$/.test(process.argv[1])) {
  let tag: string | undefined;
  try {
    tag = execFileSync("git", ["describe", "--tags", "--match", "v*", "--abbrev=0"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || undefined;
  } catch {
    tag = undefined;
  }
  const out = process.argv[2];
  if (!out) throw new Error("usage: release-notes.js <out.md>");
  writeFileSync(out, renderNotes(notesSince(tag)));
  console.log(`Release notes written to ${out} (since ${tag ?? "the beginning"}).`);
}
