import { foldVi, isoWeekVn, vnParts, type Bi } from "@linglot/core";
import { cutOriginal } from "../../src/words.js";
import { STAT_NAMES, readWritten, type Cell, type StatKind } from "../../src/domain/stats-table.js";
import { resolveName } from "../../src/matching.js";
import { K12_DONE } from "../../src/domain/scores.js";
import { spanOf } from "../../src/stats.js";
import { studentAmong } from "../../src/student-person.js";
import { byPersonOf, propose, roundOf, settingsOf, statsTimes, statsWeekAt, type Ctx, type Round, type StatsArgs } from "./engine.js";

/* What an approver changes in the table that waits for a yes: a cell, the notebook shown, a child praised by name. */

/** A class code on folded text, and a column of the table, as named groups. */
export const CLS = String.raw`[abc][12]\.\d+|ie\s?\d+`;
export const KIND = String.raw`(?<kind>vo chua (?:workbook|wb)|vo chua (?:bai )?viet|workbook|wb|(?:ta\s?)?k\s?12|shadowing|shadow|bai viet|tom tat|writing|summary|vo ghi|vo|notebook)`;
export const classOf = (s: string): string => s.toUpperCase().replace(/\s+/gu, "");
export function kindOf(word: string): StatKind {
  if (word.startsWith("vo chua")) return word.endsWith("viet") ? "writing_fix" : "workbook_fix";
  if (/k\s?12/u.test(word)) return "k12";
  if (word.startsWith("shadow")) return "shadowing";
  if (/^(?:bai viet|tom tat|writing|summary)$/u.test(word)) return "summary";
  if (/^(?:vo|notebook)/u.test(word)) return "notebook";
  return "workbook";
}

/** The text of a named group cut out of the original words (diacritics kept); "" when the match carries no indices. */
export function cutNamed(m: RegExpMatchArray | RegExpExecArray, original: string, name: string): string {
  const idx = m.indices;
  const span = idx?.groups?.[name];
  if (!idx || !span) return "";
  const i = idx.findIndex((x, k) => k > 0 && x !== undefined && x[0] === span[0] && x[1] === span[1]);
  return i > 0 ? cutOriginal(m, original, i) : "";
}

export type Edit = { what: "cell"; kind: StatKind; student: string; value: string } | { what: "book" } | { what: "praise"; student: string };

const HEAD = String.raw`^\s*(?:#a\d+\s*[:：-]?\s*)?(?:(?<cls>${CLS})\s*[:：]\s*)?sua(?:\s+lai)?\s*[:：]?\s*`;
const TAIL = String.raw`(?:\s*#a\d+)?[\s.!]*$`;
const CELL = new RegExp(String.raw`${HEAD}(?:diem\s+|cot\s+)?${KIND}\s+(?:cua\s+)?(?:ban\s+|em\s+)?(?<student>.+?)\s+(?:thanh|la|=)\s+(?<value>.+?)${TAIL}`, "du");
const BOOK = new RegExp(String.raw`${HEAD}(?:bo|xoa)\s+(?:khen\s+|anh\s+|phan\s+)*(?:quyen\s+)?vo(?:\s+(?:ghi|dep(?:\s+nhat)?))?${TAIL}`, "du");
const PRAISE = new RegExp(String.raw`${HEAD}(?:bo|xoa)\s+(?:khen|tuyen duong)\s+(?:ban\s+|em\s+)?(?<student>.+?)${TAIL}`, "du");

/** Reads "sửa Workbook của An thành 9", "sửa: bỏ khen vở", "B1.9: sửa: bỏ khen An"; undefined for anything else. */
export function parseEdit(text: string): { classId?: string; edit: Edit } | undefined {
  const folded = foldVi(text);
  const cell = CELL.exec(folded);
  const m = cell ?? BOOK.exec(folded) ?? PRAISE.exec(folded);
  if (!m?.groups) return undefined;
  const cls = m.groups.cls === undefined ? {} : { classId: classOf(m.groups.cls) };
  const student = m.groups.student === undefined ? "" : cutNamed(m, text, "student");
  if (cell) {
    const value = cutNamed(cell, text, "value");
    return student === "" || value === "" ? undefined : { ...cls, edit: { what: "cell", kind: kindOf(cell.groups?.kind ?? ""), student, value } };
  }
  return { ...cls, edit: student === "" ? { what: "book" } : { what: "praise", student } };
}

/** The cell a correction sets, read as a teacher's cell in the file is; undefined when the words say nothing a table can show. */
export function parseCorrection(kind: StatKind, text: string): Cell | undefined {
  const w = readWritten(kind, text.replace(/[.!]+$/u, ""));
  if (!w || w.state === "text" || w.hidden === true) return undefined;
  const { state, text: shown, value, share, lacks } = w;
  return { state, text: shown, corrected: true, ...(value === undefined ? {} : { value }), ...(share === undefined ? {} : { share }), ...(lacks === undefined ? {} : { lacks }) };
}

/** The class's table that can still be changed: made, not in the main group yet, before the time approvals end. */
export function waitingRound(ctx: Ctx, classId: string): Round | undefined {
  const weeks = ctx.db.prepare("SELECT iso_week FROM f_weekly_stats_rounds WHERE class_id = ? AND status <> 'skipped' ORDER BY iso_week DESC LIMIT 3").all(classId) as { iso_week: string }[];
  const now = ctx.clock.now().getTime();
  const week = weeks.find((w) => now < statsTimes(settingsOf(ctx, classId), w.iso_week).until.getTime() && byPersonOf(ctx, classId, w.iso_week) === undefined && roundOf(ctx, classId, w.iso_week)?.status !== "posted")?.iso_week;
  return week === undefined ? undefined : roundOf(ctx, classId, week);
}

const MARK: Bi = { vi: "điểm từ 0 đến 10, ví dụ 8,6", en: "a mark from 0 to 10, e.g. 8.6" };
const HANDED_IN: Bi = { vi: "đã nộp, thiếu hoặc chưa nộp", en: "đã nộp (handed in), thiếu (incomplete) or chưa nộp (not handed in)" };
/** What each column takes. */
const HOW: Record<StatKind, Bi> = {
  workbook: MARK,
  summary: MARK,
  shadowing: { vi: "phần trăm, ví dụ 95", en: "a percentage, e.g. 95" },
  k12: { vi: "số câu đúng như 18/20, hoặc Rất tốt, Tốt, Khá, Đạt, Không đạt, Chưa làm", en: "right answers such as 18/20, or Rất tốt, Tốt, Khá, Đạt, Không đạt, Chưa làm" },
  notebook: HANDED_IN,
  workbook_fix: HANDED_IN,
  writing_fix: HANDED_IN,
};

/** `ok`: the new version was put to the approvers (or, in shadow, would be). */
type Edited = { ok: boolean; text: Bi; /** Not done: why, and what is missing. */ why?: string; need?: string };
const no = (vi: string, en: string, why: string, need?: string): Edited => ({ ok: false, text: { vi, en }, why, ...(need !== undefined ? { need } : {}) });

/** The name is nobody's in this class, or could be two children's. */
function whoIs(classId: string, typed: string, options: readonly { name: string }[]): Edited {
  const names = options.map((o) => o.name).join(", ");
  return names === ""
    ? no(`Lớp ${classId} chưa có bạn nào tên “${typed}” ạ.`, `${classId} has nobody called “${typed}”.`, "lớp không có tên này", "họ tên đúng của bạn")
    : no(`“${typed}” là bạn nào ạ: ${names}?`, `Which “${typed}”: ${names}?`, "có nhiều bạn hợp với tên này", "họ tên đầy đủ");
}

/**
 * From Friday until the table is made on Monday: work a colleague says was done ("cứ thống kê Lan đã hoàn thành") is recorded as handed
 * in, and the table takes it from there. Undefined for anything else.
 */
function doneBeforeTable(ctx: Ctx, classId: string, edit: Edit, by: string): Edited | undefined {
  const now = ctx.clock.now();
  const day = vnParts(now).weekday;
  if (edit.what !== "cell" || (day > 1 && day < 5)) return undefined;
  const week = day === 1 ? statsWeekAt(now) : isoWeekVn(now);
  if (byPersonOf(ctx, classId, week) !== undefined || roundOf(ctx, classId, week)?.status === "posted") return undefined;
  const cell = parseCorrection(edit.kind, edit.value);
  if (cell === undefined || (cell.state !== "done" && cell.text !== K12_DONE)) return undefined;
  const work = ctx.pack.weeks.assignments(classId, week).filter((a) => a.kind === edit.kind);
  if (work.length === 0) return undefined;
  const who = studentAmong(ctx, ctx.pack.students.list(classId), edit.student);
  if (!who.ok) return whoIs(classId, edit.student, who.options);
  for (const a of work) ctx.pack.submissions.mark({ studentId: who.student.id, classId, isoWeek: week, assignmentId: a.id, onTime: true, by });
  const { from, to } = spanOf(week);
  const kind = STAT_NAMES[edit.kind];
  return {
    ok: true,
    text: {
      vi: `{{Me}} ghi ${kind.vi} tuần ${from} - ${to} của ${who.student.name} là ${cell.text.toLowerCase()} rồi ạ; bảng thống kê thứ 2 lấy theo đó.`,
      en: `${who.student.name}'s ${kind.en} of ${from} - ${to} is recorded as done; Monday's table takes it from there.`,
    },
  };
}

/** Changes the class's waiting table and shows the approvers the new version; a yes given before no longer counts. `by`: who asked. */
export async function applyEdit(ctx: Ctx, classId: string, edit: Edit, shadow: boolean, by: string): Promise<Edited> {
  const round = waitingRound(ctx, classId);
  const kept = round === undefined ? doneBeforeTable(ctx, classId, edit, by) : undefined;
  if (kept) return kept;
  if (!round) return no(`Lớp ${classId} hiện không có bảng thống kê nào sắp đăng ạ. Bảng đã đăng thì {{you}} sửa trong file của lớp giúp {{me}} nhé.`, `${classId} has no table about to be posted. A table already posted is corrected in the class's file.`, "không có bảng nào sắp đăng", "nếu là điểm mới thì ghi bằng scores.enter");
  const args: StatsArgs = structuredClone(round.args);
  let change: Bi;
  if (edit.what === "book") {
    if (!args.best) return no(`Bảng lớp ${classId} không có phần khen vở ạ.`, `The post of ${classId} shows no notebook.`, "bảng không khen vở nào");
    change = { vi: `bỏ phần khen vở của ${args.best.name}`, en: `the notebook of ${args.best.name} is left out` };
    delete args.best;
  } else {
    const who = resolveName(edit.student, args.table.rows.map((r) => ({ id: r.studentId, name: r.name })));
    if (!who.ok) return whoIs(classId, edit.student, who.options);
    const row = args.table.rows.find((r) => r.studentId === who.student.id);
    if (edit.what === "praise") {
      args.mute = [...new Set([...args.mute, who.student.id])];
      change = { vi: `không khen riêng ${who.student.name}`, en: `${who.student.name} is not praised by name` };
    } else {
      const col = args.table.columns.indexOf(edit.kind);
      const kind = STAT_NAMES[edit.kind];
      if (col < 0 || !row) return no(`Bảng lớp ${classId} tuần này không có cột ${kind.vi} ạ.`, `The table of ${classId} has no ${kind.en} column this week.`, "bảng tuần này không có cột đó");
      const cell = parseCorrection(edit.kind, edit.value);
      if (!cell) return no(`Cột ${kind.vi} ghi ${HOW[edit.kind].vi}. “${edit.value}” là bao nhiêu ạ?`, `The ${kind.en} column takes ${HOW[edit.kind].en}. How much is “${edit.value}”?`, "giá trị này không ghi được vào cột", HOW[edit.kind].vi);
      const was = row.cells[col]?.text ?? "";
      change = { vi: `${kind.vi} của ${row.name}: ${was === "" ? "(trống)" : was} → ${cell.text}`, en: `${row.name}'s ${kind.en}: ${was === "" ? "(empty)" : was} → ${cell.text}` };
      row.cells[col] = cell;
    }
  }
  if (shadow) return { ok: true, text: { vi: `(Chế độ thử) Sẽ sửa: ${change.vi}.`, en: `(Trial mode) Would change: ${change.en}.` } };
  await propose(ctx, args, [change]);
  return { ok: true, text: { vi: `{{Me}} sửa rồi ạ (${change.vi}) và gửi bảng mới ở trên.`, en: `Done (${change.en}); the new version is above.` } };
}
