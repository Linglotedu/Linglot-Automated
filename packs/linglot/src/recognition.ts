import { compactVi, normalizeVi, type GroupKind } from "@linglot/core";
import { CLASS_ID_PATTERN } from "./class-id.js";

/** The group names the rules look for. They only propose: the control and test groups are pinned by id (M5). */
export type RecognitionConfig = { control: string[]; test: string[]; staff: string[] };

export type Recognition = {
  kind: GroupKind;
  classId?: string;
  /** The student's name as written in a private group's name (original spelling, trimmed). */
  studentName?: string;
  confidence: number;
  /** Why, for the evidence record. */
  reason: string;
};

/** Where the name starts with a class code: "b1.10", "ie9". Not followed by a letter or digit ("b1.10" is not "b1.1"). */
const CLASS_PREFIX = new RegExp(String.raw`^(${CLASS_ID_PATTERN.source.slice(1, -1)})(?![\p{L}\p{N}])`, "iu");
const ONE_TO_ONE = /(?:^|[^\d])1\s*-\s*1(?:[^\d]|$)/u;
const SEPARATORS = /^[\s.\-–—_:,;|]+/u;

/**
 * A class's teacher group: "GV B2.11", and the same words after the code ("B1.9 GV", "B1.9 nhóm giáo viên"). Nothing but the
 * class code may remain, so "GV LINGLOT ONLINE" or a student called "Gv …" never reads as one.
 */
const TEACHERS_WORD = String.raw`(?:nhom\s+)?(?:gv|giao\s+vien)`;
const TEACHERS = new RegExp(String.raw`^(?:${TEACHERS_WORD}[\s.\-–—_:]*(?:lop\s+)?(?<a>[abc][12]\s?\.\s?\d+|ie\s?\d+)|(?:lop\s+)?(?<b>[abc][12]\s?\.\s?\d+|ie\s?\d+)[\s.\-–—_:]+${TEACHERS_WORD})(?:[\s.\-–—]+linglot)?[\s.]*$`, "u");

/** foldVi for one code point, without trimming (a space stays a space). */
const foldChar = (ch: string): string => ch.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gu, "d");

/** Folds each code point of the NFC text on its own, so a position in the folded text maps back to the original. */
function foldWithOffsets(original: string): { folded: string; offsets: number[] } {
  let folded = "";
  const offsets: number[] = [];
  let pos = 0;
  for (const ch of original) {
    const f = foldChar(ch);
    for (let k = 0; k < f.length; k++) offsets.push(pos);
    folded += f;
    pos += ch.length;
  }
  offsets.push(original.length);
  return { folded, offsets };
}

const sameName = (name: string, list: string[]): boolean => list.some((n) => compactVi(n) === compactVi(name));

/**
 * Reads a group's name. Matching works on the folded text (no diacritics, any case), so NFD input and a missing accent
 * give the same answer.
 * - control / test / staff: the name equals one of the configured names (punctuation and spacing ignored);
 * - teachers: "GV" and a class code, nothing else;
 * - one_to_one: the name contains "1-1";
 * - main: a class code, then "nhóm chính";
 * - private: a class code, a separator ("." "-" or a space) and a remaining name;
 * - anything else: unknown.
 */
export function recognizeGroup(name: string, cfg: RecognitionConfig): Recognition {
  const text = normalizeVi(name);
  if (sameName(text, cfg.control)) return { kind: "control", confidence: 0.6, reason: "tên trùng tên nhóm điều hành" };
  if (sameName(text, cfg.test)) return { kind: "test", confidence: 0.6, reason: "tên trùng tên nhóm thử nghiệm" };
  if (sameName(text, cfg.staff)) return { kind: "staff", confidence: 0.8, reason: "tên trùng tên nhóm giáo viên" };

  const { folded, offsets } = foldWithOffsets(text);
  const gv = TEACHERS.exec(folded.trim());
  if (gv) return { kind: "teachers", classId: (gv.groups?.a ?? gv.groups?.b ?? "").toUpperCase().replace(/\s+/gu, ""), confidence: 0.95, reason: "tên có dạng GV <lớp>" };
  if (ONE_TO_ONE.test(folded)) return { kind: "one_to_one", confidence: 0.85, reason: "tên có dạng 1-1" };

  const m = CLASS_PREFIX.exec(folded);
  if (!m) return { kind: "unknown", confidence: 0, reason: "tên không theo mẫu nào" };
  const classId = (m[1] as string).toUpperCase();
  const afterCode = folded.slice(m[0].length);
  const rest = afterCode.replace(SEPARATORS, "");
  if (rest.startsWith("nhom chinh")) return { kind: "main", classId, confidence: 0.95, reason: "tên có dạng <lớp> NHÓM CHÍNH" };
  // A private group needs a separator between the code and the name.
  if (rest !== "" && SEPARATORS.test(afterCode)) {
    const start = offsets[folded.length - rest.length] ?? text.length;
    const studentName = text.slice(start).trim();
    if (studentName !== "") return { kind: "private", classId, studentName, confidence: 0.7, reason: "tên có dạng <lớp>. <tên học sinh>" };
  }
  return { kind: "unknown", classId, confidence: 0.2, reason: "có mã lớp nhưng chưa rõ nhóm gì" };
}
