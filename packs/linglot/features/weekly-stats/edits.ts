import { cutOriginal, foldVi, type Bi } from "@linglot/core";
import { STAT_NAMES, readWritten, type Cell, type StatKind } from "../../src/domain/stats-table.js";
import { resolveName } from "../../src/matching.js";
import { byPersonOf, propose, roundOf, settingsOf, statsTimes, type Ctx, type Round, type StatsArgs } from "./engine.js";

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
  const idx = (m as RegExpMatchArray & { indices?: ([number, number] | undefined)[] & { groups?: Record<string, [number, number] | undefined> } }).indices;
  const span = idx?.groups?.[name];
  if (!idx || !span) return "";
  const i = idx.findIndex((x, k) => k > 0 && x !== undefined && x[0] === span[0] && x[1] === span[1]);
  return i > 0 ? cutOriginal(m as RegExpMatchArray, original, i) : "";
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

/** The class's table that can still be changed: made, not posted, before the time approvals end. */
export function waitingRound(ctx: Ctx, classId: string): Round | undefined {
  const weeks = ctx.db.prepare("SELECT iso_week FROM f_weekly_stats_rounds WHERE class_id = ? AND status IN ('drafting', 'approved') ORDER BY iso_week DESC LIMIT 3").all(classId) as { iso_week: string }[];
  const now = ctx.clock.now().getTime();
  const week = weeks.find((w) => now < statsTimes(settingsOf(ctx, classId), w.iso_week).until.getTime() && byPersonOf(ctx, classId, w.iso_week) === undefined)?.iso_week;
  return week === undefined ? undefined : roundOf(ctx, classId, week);
}

const HOW: Record<StatKind, Bi> = {
  workbook: { vi: "điểm từ 0 đến 10, ví dụ 8,6", en: "a mark from 0 to 10, e.g. 8.6" },
  summary: { vi: "điểm từ 0 đến 10, ví dụ 8,6", en: "a mark from 0 to 10, e.g. 8.6" },
  shadowing: { vi: "phần trăm, ví dụ 95", en: "a percentage, e.g. 95" },
  k12: { vi: "số câu đúng như 18/20, hoặc Rất tốt, Tốt, Khá, Đạt, Không đạt, Chưa làm", en: "right answers such as 18/20, or Rất tốt, Tốt, Khá, Đạt, Không đạt, Chưa làm" },
  notebook: { vi: "đã nộp, thiếu hoặc chưa nộp", en: "đã nộp (handed in), thiếu (incomplete) or chưa nộp (not handed in)" },
  workbook_fix: { vi: "đã nộp, thiếu hoặc chưa nộp", en: "đã nộp (handed in), thiếu (incomplete) or chưa nộp (not handed in)" },
  writing_fix: { vi: "đã nộp, thiếu hoặc chưa nộp", en: "đã nộp (handed in), thiếu (incomplete) or chưa nộp (not handed in)" },
};

/** `ok`: the new version was put to the approvers (or, in shadow, would be). */
export type Edited = { ok: boolean; text: Bi };
const no = (vi: string, en: string): Edited => ({ ok: false, text: { vi, en } });

/** Changes the class's waiting table and shows the approvers the new version; a yes given before no longer counts. */
export async function applyEdit(ctx: Ctx, classId: string, edit: Edit, shadow: boolean): Promise<Edited> {
  const round = waitingRound(ctx, classId);
  if (!round) return no(`Lớp ${classId} không có bảng thống kê nào đang chờ duyệt nên {{me}} chưa sửa gì ạ. Bảng đã đăng thì {{you}} sửa trong file của lớp nhé.`, `${classId} has no table waiting for approval, so I changed nothing. For a table already posted, please correct the class's file.`);
  const args: StatsArgs = structuredClone(round.args);
  let change: Bi;
  if (edit.what === "book") {
    if (!args.best) return no(`Bảng lớp ${classId} không có phần khen vở nên {{me}} chưa sửa gì ạ.`, `The post of ${classId} shows no notebook, so I changed nothing.`);
    change = { vi: `bỏ phần khen vở của ${args.best.name}`, en: `the notebook of ${args.best.name} is left out` };
    delete args.best;
  } else {
    const who = resolveName(edit.student, args.table.rows.map((r) => ({ id: r.studentId, name: r.name })));
    if (!who.ok) {
      const names = who.options.map((o) => o.name).join(", ");
      return names === ""
        ? no(`{{Me}} không thấy bạn nào tên “${edit.student}” trong bảng lớp ${classId} nên chưa sửa gì ạ.`, `I cannot find anyone called “${edit.student}” in the table of ${classId}; nothing was changed.`)
        : no(`“${edit.student}” là bạn nào ạ: ${names}? {{You}} ghi đủ họ tên giúp {{me}} nhé.`, `Which “${edit.student}”: ${names}? Please write the full name.`);
    }
    const row = args.table.rows.find((r) => r.studentId === who.student.id);
    if (edit.what === "praise") {
      args.mute = [...new Set([...args.mute, who.student.id])];
      change = { vi: `không khen riêng ${who.student.name}`, en: `${who.student.name} is not praised by name` };
    } else {
      const col = args.table.columns.indexOf(edit.kind);
      const kind = STAT_NAMES[edit.kind];
      if (col < 0 || !row) return no(`Bảng lớp ${classId} tuần này không có cột ${kind.vi} nên {{me}} chưa sửa gì ạ.`, `The table of ${classId} has no ${kind.en} column this week; nothing was changed.`);
      const cell = parseCorrection(edit.kind, edit.value);
      if (!cell) return no(`{{Me}} chưa hiểu “${edit.value}” cho cột ${kind.vi}. {{You}} ghi ${HOW[edit.kind].vi} giúp {{me}} nhé.`, `I could not read “${edit.value}” for the ${kind.en} column. Please write ${HOW[edit.kind].en}.`);
      const was = row.cells[col]?.text ?? "";
      change = { vi: `${kind.vi} của ${row.name}: ${was === "" ? "(trống)" : was} → ${cell.text}`, en: `${row.name}'s ${kind.en}: ${was === "" ? "(empty)" : was} → ${cell.text}` };
      row.cells[col] = cell;
    }
  }
  if (shadow) return { ok: true, text: { vi: `(Chế độ thử: chưa sửa và chưa gửi gì.) Sẽ sửa: ${change.vi}.`, en: `(Trial mode: nothing was changed or sent.) Would change: ${change.en}.` } };
  await propose(ctx, args, [change]);
  return { ok: true, text: { vi: `{{Me}} sửa rồi ạ (${change.vi}) và gửi bảng mới để duyệt.`, en: `Done (${change.en}); I sent the new version for approval.` } };
}
