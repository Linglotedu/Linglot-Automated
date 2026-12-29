import type { ActionResult, FeatureCtx } from "@linglot/core";
import { notDone } from "./coping.js";
import { almostNamed, bareStudentName, resolveName } from "./matching.js";
import type { LinglotServices } from "./services.js";
import type { StudentRecord } from "./students.js";

type Ctx = FeatureCtx<LinglotServices>;

type StudentFound = { ok: true; student: StudentRecord } | { ok: false; options: StudentRecord[] };

/**
 * The student a colleague means among `roster`: the full name, the end of it only one student has ("An", "Gia Bảo"), a nickname
 * somebody told him, without accents, or with one slip in a word. Two students it could be are both given back, never guessed.
 */
export function studentAmong(ctx: Ctx, roster: StudentRecord[], typed: string): StudentFound {
  const bare = bareStudentName(typed);
  const nick = new Set([...new Set(roster.map((s) => s.classId))].flatMap((c) => [...ctx.pack.notebook.nicknamed(c, bare), ...ctx.pack.notebook.nicknamed(c, typed)]));
  const called = roster.filter((s) => nick.has(s.id));
  const read = [typed, bare].map((n) => resolveName(n, roster)).find((r) => r.ok) ?? resolveName(bare, roster);
  const real = read.ok ? [read.student] : read.options;
  // One child's nickname may be another's real name.
  const both = [...called, ...real.filter((s) => !nick.has(s.id))];
  if (called.length > 0) return both.length === 1 ? { ok: true, student: both[0] as StudentRecord } : { ok: false, options: both };
  if (read.ok || read.options.length > 0) return read;
  const almost = almostNamed(bare, roster);
  return almost.length === 1 ? { ok: true, student: almost[0] as StudentRecord } : { ok: false, options: almost };
}

/** "An, Bình và Lê Na": one name, or each of several. */
export const namesIn = (said: string): string[] => said.split(/[,;\n]|\s(?:và|and)\s/u).map((x) => x.trim()).filter((x) => x !== "");

/** The student of a class a colleague names, or what to say: who it could be, or that the class has no list yet. */
export function findStudent(ctx: Ctx, classId: string, typed: string): { ok: true; student: StudentRecord } | { ok: false; result: ActionResult } {
  const roster = ctx.pack.students.list(classId);
  if (roster.length === 0) {
    return {
      ok: false,
      result: notDone({ vi: `Lớp ${classId} {{me}} chưa có danh sách học viên nên chưa biết “${typed}” là bạn nào ạ.`, en: `I have no student list for ${classId} yet, so I do not know who “${typed}” is.` }, { why: `lớp ${classId} chưa có danh sách học viên`, need: "danh sách học viên hoặc bảng tính của lớp" }),
    };
  }
  const r = studentAmong(ctx, roster, typed);
  return r.ok ? r : { ok: false, result: whichStudent(typed, r.options, `lớp ${classId}`, classId) };
}

/** Asks which student a name means, with who it could be; or says nobody there is called that. */
export function whichStudent(typed: string, options: readonly StudentRecord[], whereVi: string, whereEn: string, withClass = false): ActionResult {
  const names = options.map((s) => (withClass ? `${s.name} (${s.classId})` : s.name));
  return names.length > 0
    ? notDone({ vi: `“${typed}” ở ${whereVi} là bạn nào ạ: ${names.join(", ")}?`, en: `Which “${typed}” in ${whereEn} is it: ${names.join(", ")}?` }, { why: "có nhiều hơn một bạn hợp với tên này, hoặc chưa chắc", need: "họ tên đầy đủ", facts: { candidates: names } })
    : notDone({ vi: `Danh sách ${whereVi} chưa có bạn nào tên “${typed}” ạ.`, en: `The list of ${whereEn} has nobody called “${typed}”.` }, { why: `danh sách ${whereVi} không có tên này`, need: "họ tên đúng của bạn" });
}
