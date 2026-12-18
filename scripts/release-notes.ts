import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { parseNote, type Note, type NoteKind } from "./repo-checks/changes.js";

/** Section headings of the release body, in the order they appear ("Thay đổi lõi" first: Tri reads those first). */
export const HEADINGS: Record<NoteKind, string> = {
  core: "Thay đổi lõi",
  feature: "Tính năng mới",
  fix: "Sửa lỗi",
  content: "Nội dung và mặc định",
  internal: "Nội bộ",
};

const ORDER: NoteKind[] = ["core", "feature", "fix", "content", "internal"];

/** The release body: notes grouped by kind, empty groups left out. */
export function renderNotes(notes: Note[]): string {
  if (notes.length === 0) return "Không có ghi chú thay đổi cho bản này.\n";
  const sections: string[] = [];
  for (const kind of ORDER) {
    const own = notes.filter((n) => n.kind === kind);
    if (own.length > 0) sections.push(`## ${HEADINGS[kind]}\n\n${own.map((n) => n.body).join("\n\n")}`);
  }
  return `${sections.join("\n\n")}\n`;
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
