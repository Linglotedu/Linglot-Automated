import { z } from "zod";
import { foldVi, inOne, type Bi } from "@linglot/core";
import { listBi } from "../common.js";
import { scoreFromSheetCell } from "../sheets/score-cell.js";
import type { LinglotServices } from "../services.js";
import { addDays, vnDay } from "./calendar.js";
import type { ImportSource } from "./imports.js";
import { isTold, K12_DONE, k12Level, type Score } from "./scores.js";
import { BOOK_KINDS, isToldOnly, missingFor, sawWork, SITE_KINDS, siteOf, toldBySite } from "./submissions.js";
import { mondayOfIsoWeek } from "./weeks.js";

/*
 * The week's statistics of a class (BS-1 §10): one table for Friday's provisional picture, Monday's final one and the class's
 * file. Every figure comes from the stores or from a person's cell in the file; what nobody knows is blank, never zero.
 */

/** The columns, always in this order and with these names (BS-1 §10). */
export const STAT_KINDS = ["workbook", "summary", "shadowing", "k12", "notebook", "workbook_fix", "writing_fix"] as const;
export type StatKind = (typeof STAT_KINDS)[number];
export const isStatKind = (k: string): k is StatKind => (STAT_KINDS as readonly string[]).includes(k);
export const STAT_NAMES: Record<StatKind, Bi> = {
  workbook: { vi: "Workbook", en: "Workbook" },
  summary: { vi: "Bài viết", en: "Writing" },
  shadowing: { vi: "Shadowing", en: "Shadowing" },
  k12: { vi: "TAK12", en: "TAK12" },
  notebook: { vi: "Vở ghi", en: "Notebook" },
  workbook_fix: { vi: "Vở chữa Workbook", en: "Workbook corrections" },
  writing_fix: { vi: "Vở chữa bài viết", en: "Writing corrections" },
};
const isBook = (k: StatKind): boolean => BOOK_KINDS.includes(k);
/** "vở ghi" inside a sentence, while Workbook, Shadowing and TAK12 keep their capitals. */
const lower = (s: string): string => (/^(?:Vở|Bài)/u.test(s) ? s.charAt(0).toLocaleLowerCase("vi") + s.slice(1) : s);
/** The names of several columns as a sentence lists them. */
export const namesOf = (kinds: readonly StatKind[]): Bi => ({ vi: kinds.map((k) => lower(STAT_NAMES[k].vi)).join(", "), en: kinds.map((k) => STAT_NAMES[k].en).join(", ") });

/** Who can fill a blank: the teacher who has not marked it, or the result page nobody has sent yet. */
export type Owner = "teacher" | ImportSource;

const zCell = z.object({
  /**
   * `mark`: a result; `done`: handed in, and nothing to mark; `partial`: a person wrote that some of it is missing; `missing`:
   * not done; `handed`: received, its mark still to come; `waiting`: nothing known yet; `excused`: not asked of this student; `text`: a
   * person's words nobody can read as one of these; `none`: no such work for this student.
   */
  state: z.enum(["mark", "done", "partial", "missing", "handed", "waiting", "excused", "text", "none"]),
  /** What the table shows. Empty: a blank. */
  text: z.string().max(80),
  /** The figure of a mark, as the file keeps it: Workbook and writing out of 10, Shadowing in %. */
  value: z.number().optional(),
  /** The result on one scale from 0 to 1, for choosing the best; never shown. */
  share: z.number().min(0).max(1).optional(),
  /** Pieces still missing beside the mark ("Tốt, thiếu 1 bài"). */
  lacks: z.number().int().min(1).optional(),
  /** The cell is not known yet, and who can fill it. */
  owner: z.enum(["teacher", "k12", "web"]).optional(),
  /** Nothing came, but he did not see all of that week: it may have been handed in. */
  unsure: z.literal(true).optional(),
  /** Changed by an approver's "sửa …". */
  corrected: z.boolean().optional(),
});
export type Cell = z.infer<typeof zCell>;

const zBi = z.object({ vi: z.string().max(3000), en: z.string().max(3000) });
export const zTable = z.object({
  columns: z.array(z.enum(STAT_KINDS)).min(1).max(STAT_KINDS.length),
  rows: z.array(z.object({ studentId: z.string().min(1), name: z.string().min(1).max(200), cells: z.array(zCell) })).min(1).max(80),
  /** What the approvers should look at; never shown to families. */
  notes: z.array(zBi).max(40).default([]),
});
export type StatsTable = z.infer<typeof zTable>;

// --- what people write in a cell ---------------------------------------------------------------------------------------------

/** A person's cell as the file has it, read. */
export type Written = Cell & {
  raw: string;
  level?: string;
  /** Right answers of questions, when that is what they wrote. */
  k12?: { correct: number; assigned: number };
  /** Words about a child that stay among the teachers. */
  hidden?: true;
};

/** "8,6": a mark as people write it, at most two decimals. */
export const markText = (v: number): string => String(Math.round(v * 100) / 100).replace(".", ",");

const LEVELS: Record<string, { text: string; share: number }> = {
  "rat tot": { text: "Rất tốt", share: 1 }, excellent: { text: "Rất tốt", share: 1 },
  tot: { text: "Tốt", share: 0.85 }, good: { text: "Tốt", share: 0.85 },
  kha: { text: "Khá", share: 0.65 }, fair: { text: "Khá", share: 0.65 },
  dat: { text: "Đạt", share: 0.4 }, pass: { text: "Đạt", share: 0.4 },
  "khong dat": { text: "Không đạt", share: 0.1 }, fail: { text: "Không đạt", share: 0.1 },
  // All exercises done, with no word on how well; the older scale of the files has it too.
  "hoan thanh": { text: K12_DONE, share: 0.75 }, "da hoan thanh": { text: K12_DONE, share: 0.75 }, "chua dat": { text: "Chưa đạt", share: 0.2 },
};
const DONE = /^(?:day du|du|da lam(?: day du)?|da hoan thanh|da nop|da co|done|complete|handed in|ok|oke|co|vo ghi|x|v)$/u;
const PARTIAL = /^(?:thieu|chua du|chua hoan thanh|incomplete)(?:\s.*)?$/u;
const MISSING = /^(?:not|not done|not handed in|missing|no|chua nop|khong nop|khong lam|ko nop|ko lam|chua co)$/u;
const UNDONE = /^(?:chua lam|not yet)$/u;
const UNMARKED = /^(?:chua cham|cho cham|dang cham)$/u;
/** Any word about AI in a child's cell is the teachers' own question (BS-1 §12): families never read it. */
const AI = /(?<![\p{L}\p{N}])(?:ai|chat\s*gpt|gpt)(?![\p{L}\p{N}])/u;

/** The codes only the newer sheet template has: there "Chưa làm" is what stands in a cell the teacher has not filled. */
export const isTemplateCode = (raw: string): boolean => /^\s*(?:nợ|miễn|chưa đủ)\s*$/iu.test(raw.normalize("NFC"));

const missingText = (kind: StatKind): string => (kind === "k12" ? "Chưa làm" : "Chưa nộp");
const withLacks = (text: string, n: number | undefined): string => (n === undefined ? text : `${text}, thiếu ${n} bài`);

/** A mark out of 10. "7/5": the sheet took 7.5 for a date; read unformatted it comes back as the day's serial number. */
function outOfTen(f: string): number | undefined {
  const of10 = /^(\d{1,2}(?:[.,]\d{1,2})?)\s*\/\s*10$/u.exec(f);
  if (of10) return scoreFromSheetCell(of10[1] as string);
  const day = /^(\d{1,2})\/(\d{1,2})$/u.exec(f);
  if (day) return scoreFromSheetCell(`2000-${(day[2] as string).padStart(2, "0")}-${(day[1] as string).padStart(2, "0")}`);
  // "9.375": an average a sheet worked out.
  const long = /^\d{1,2}[.,]\d{3,}$/u.test(f) ? Number(f.replace(",", ".")) : undefined;
  if (long !== undefined) return long <= 10 ? Math.round(long * 100) / 100 : undefined;
  return /^\d{5}$/u.test(f) ? scoreFromSheetCell(Number(f)) : scoreFromSheetCell(f.replace(/\s*(?:d|diem)$/u, ""));
}

/** "80", "85/100": the writing of some classes is marked out of 100. A number a little over 10 is more likely a slip. */
function outOfHundred(f: string): number | undefined {
  const m = /^(\d{1,3}(?:[.,]\d+)?)\s*(\/\s*100)?$/u.exec(f);
  const n = Number(m?.[1]?.replace(",", "."));
  return n <= 100 && (m?.[2] !== undefined || n >= 20) ? n : undefined;
}

function percent(f: string): number | undefined {
  const m = /^(\d{1,3}(?:[.,]\d+)?)\s*(%)?(?:\s*\/\s*100)?$/u.exec(f);
  if (!m) return undefined;
  const n = Number((m[1] as string).replace(",", "."));
  // A cell formatted as a percentage comes back as a fraction: 0.95.
  const value = n > 0 && n <= 1 && m[2] === undefined ? n * 100 : n;
  return value <= 100 ? Math.round(value * 100) / 100 : undefined;
}

/**
 * What a person wrote in a cell of this column. Notes in brackets are left aside ("6.5 (nộp bù)" is 6.5). Only what reads as a
 * mark or a state is shown; any other words show "–" (`hidden`) and go to the teachers as written, never a mark. `codes`: the tab uses the newer template. Undefined for an empty cell.
 */
export function readWritten(kind: StatKind, written: string, o: { codes?: boolean } = {}): Written | undefined {
  const raw = written.normalize("NFC").replace(/\s+/gu, " ").trim();
  const base = raw.replace(/\([^)]*\)?/gu, " ").replace(/\s+/gu, " ").trim();
  const f = foldVi(base).replace(/[.!]+$/u, "").trim();
  if (raw === "" || /^[-–—]?$/u.test(f)) return undefined;
  if (AI.test(foldVi(raw)) && !/^\d/u.test(f)) return { raw, state: "text", text: "–", hidden: true };

  if (kind === "workbook" || kind === "summary") {
    const value = outOfTen(f);
    if (value !== undefined) return { raw, state: "mark", text: markText(value), value, share: value / 10 };
    // Shown as the teacher wrote it, counted out of 10 like every other.
    const of100 = kind === "summary" ? outOfHundred(f) : undefined;
    if (of100 !== undefined) return { raw, state: "mark", text: markText(of100), value: Math.round(of100 * 10) / 100, share: of100 / 100 };
  } else if (kind === "shadowing") {
    const value = percent(f);
    if (value !== undefined) return { raw, state: "mark", text: `${markText(value)}%`, value, share: value / 100 };
  } else if (kind === "k12") {
    const m = /^(\d{1,3})\s*\/\s*(\d{1,3})(?:\s*cau)?$/u.exec(f);
    if (m && Number(m[2]) > 0 && Number(m[1]) <= Number(m[2]) * 2) {
      const k12 = { correct: Number(m[1]), assigned: Number(m[2]) };
      const level = k12Level(k12.correct, k12.assigned);
      return { raw, state: "mark", text: level, share: Math.min(1, k12.correct / k12.assigned), level, k12 };
    }
    const w = /^(.+?)(?:\s*[,;+-]?\s*thieu\s*(\d{1,2})\s*bai)?$/u.exec(f);
    const level = LEVELS[(w?.[1] ?? "").trim()];
    if (level) {
      const lacks = Number(w?.[2] ?? 0) || undefined;
      return { raw, state: "mark", text: withLacks(level.text, lacks), share: level.share, level: level.text, ...(lacks === undefined ? {} : { lacks }) };
    }
  }

  if (f === "mien" || f === "exempt") return { raw, state: "excused", text: "Miễn" };
  // A Workbook waits for no mark, so a cell nobody filled says nothing of it.
  if (kind === "workbook" && UNDONE.test(f) && o.codes === true) return undefined;
  if (UNMARKED.test(f) || (UNDONE.test(f) && o.codes === true && kind !== "k12")) return { raw, state: "handed", text: "", owner: "teacher" };
  if (MISSING.test(f) || UNDONE.test(f)) return { raw, state: "missing", text: missingText(kind) };
  if (isBook(kind)) {
    if (DONE.test(f)) return { raw, state: "done", text: "Đã nộp" };
    if (PARTIAL.test(f)) return { raw, state: "partial", text: "Thiếu" };
    const level = LEVELS[f];
    if (level) return { raw, state: "done", text: level.text, share: level.share };
  }
  if (DONE.test(f)) return { raw, state: "done", text: "Đã nộp" };
  if (PARTIAL.test(f)) return { raw, state: "partial", text: "Thiếu" };
  // Words nobody can read as a state never reach a class or a family: they show "–", and the teachers see them as written.
  return { raw, state: "text", text: "–", hidden: true };
}

// --- the table ---------------------------------------------------------------------------------------------------------------

/** What the class's file says about a week: the cells people wrote, the columns they filled, and the columns of the week before. */
export type FileWeek = { cells: Map<string, Partial<Record<StatKind, Written>>>; columns: StatKind[]; before: StatKind[] };

type Stores = Pick<LinglotServices, "weeks" | "students" | "submissions" | "scores" | "claims" | "imports" | "families" | "calendar"> & { handMarked: Pick<LinglotServices["handMarked"], "holds"> };

const BY_BOT = new Set(["bot", "screenshot"]);
const avg = (list: number[]): number => list.reduce((a, b) => a + b, 0) / list.length;
/** A cell without the parts that are undefined, as the schema wants it. */
const cellOf = (c: { [K in keyof Cell]?: Cell[K] | undefined } & Pick<Cell, "state" | "text">): Cell => Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined)) as Cell;

/** The results of one kind as one cell; undefined when none of them carries a figure or a word. `lost`: pieces surely missing. */
function markOf(kind: StatKind, scores: Score[], lost: number | undefined): Cell | undefined {
  if (scores.length === 0) return undefined;
  // A result entered for the week as a whole stands for every piece of the kind.
  const whole = scores.filter((s) => s.assignmentId === undefined).at(-1);
  const list = whole ? [whole] : scores;
  const lacks = whole ? undefined : lost;
  const last = list.at(-1) as Score;
  if (kind === "k12") {
    const counted = list.filter((s) => s.correct !== undefined && s.assigned !== undefined && s.assigned > 0);
    const right = counted.reduce((n, s) => n + Math.min(s.correct as number, s.assigned as number), 0);
    const asked = counted.reduce((n, s) => n + (s.assigned as number), 0);
    // Several papers are judged together, unless a person gave a level without the figures.
    const level = counted.length > 1 && counted.length === list.length ? k12Level(right, asked) : (last.level ?? (asked > 0 ? k12Level(right, asked) : undefined));
    const said = Number(/thieu\s*(\d{1,2})\s*bai/u.exec(foldVi(last.remark ?? ""))?.[1] ?? 0) || undefined;
    if (level === undefined) return said === undefined ? undefined : { state: "partial", text: `Thiếu ${said} bài` };
    return cellOf({ state: "mark", text: withLacks(level, lacks ?? said), share: LEVELS[foldVi(level).trim()]?.share, lacks: lacks ?? said });
  }
  if (isBook(kind)) {
    const word = list.filter((s) => !BY_BOT.has(s.source)).at(-1)?.level;
    const read = word === undefined ? undefined : readWritten(kind, word);
    return read === undefined || read.hidden === true ? { state: "done", text: "Đã nộp" } : cellOf({ state: read.state, text: read.text, share: read.share });
  }
  const values = list.flatMap((s) => (s.value === undefined ? [] : [s.value]));
  if (values.length === 0) return undefined;
  const max = kind === "shadowing" ? 100 : 10;
  const value = values.length === 1 ? (values[0] as number) : kind === "shadowing" ? Math.round(avg(values)) : Math.round(avg(values) * 10) / 10;
  if (value < 0 || value > max) return undefined;
  return cellOf({ state: "mark", text: withLacks(kind === "shadowing" ? `${markText(value)}%` : markText(value), lacks), value, share: value / max, lacks });
}

/**
 * The week's table at `now`. Columns: the work the plan set, and any other kind with a result or a person's cell this week; a
 * week with lessons but no readable plan takes the columns of the week before, for its teachers to fill (not the Workbook: nobody marks it).
 * A Workbook that was handed in is complete, with a mark where a teacher or the homework site gave one; a mark is waited for only where the
 * teacher marks that student's by hand this week. A person's cell in the file wins, except that a "not done yet" gives way to a result that
 * came since. `final` (Monday): the whole week counts; otherwise (Friday) only what was due by now. A student who joined later has no cell for
 * what was due before. Undefined when there is nothing to show.
 */
export function buildTable(
  p: Stores,
  classId: string,
  week: string,
  now: Date,
  o: { final: boolean; kinds: Partial<Record<StatKind, boolean>>; file?: FileWeek | undefined },
): StatsTable | undefined {
  const shown = (k: StatKind): boolean => o.kinds[k] !== false;
  const set = p.weeks.assignments(classId, week).filter((a) => isStatKind(a.kind) && shown(a.kind));
  const scores = p.scores.forWeek(classId, week).filter((s) => isStatKind(s.kind));
  const students = p.students.list(classId);
  if (students.length === 0) return undefined;
  const monday = mondayOfIsoWeek(week);
  const sunday = addDays(monday, 6);
  let columns = STAT_KINDS.filter((k) => shown(k) && (set.some((a) => a.kind === k) || scores.some((s) => s.kind === k) || o.file?.columns.includes(k) === true));
  const guessed = columns.length === 0;
  if (guessed) {
    const from = new Date(`${monday}T00:00:00+07:00`);
    const taught = p.calendar.list(classId, from, new Date(from.getTime() + 7 * 86_400_000)).some((s) => s.status === "held" || s.status === "planned");
    columns = STAT_KINDS.filter((k) => taught && k !== "workbook" && shown(k) && o.file?.before.includes(k) === true);
  }
  if (columns.length === 0) return undefined;

  const joined = new Map(p.students.joinedSince(classId, new Date(0)).map((s) => [s.id, vnDay(s.joinedAt)]));
  const missing = new Map(missingFor(p, classId, week, now, { upcoming: o.final }).map((m) => [m.studentId, [...m.items, ...m.claimed]]));
  const claims = p.claims.forWeek(classId, week);
  const subs = p.submissions.forWeek(classId, week, { closed: true }).filter((s) => s.counts);
  const kindOf = new Map(set.map((a) => [a.id, a.kind]));
  /** Work a colleague told him the names for: who is not among them has not handed it in. */
  const listed = new Set(STAT_KINDS.filter((k) => new Set(subs.filter((s) => isToldOnly(s) && kindOf.get(s.assignmentId ?? "") === k).map((s) => s.studentId)).size > 1));
  const sites = new Map(columns.filter((k) => SITE_KINDS.includes(k)).map((k) => [k, toldBySite(p, classId, week, k)]));
  const notes: Bi[] = [];

  const cell = (st: { id: string; name: string }, kind: StatKind): Cell => {
    const since = joined.get(st.id);
    const asked = set.filter((a) => a.kind === kind && p.weeks.isFor(a, st.id) && (since === undefined || vnDay(a.dueAt) >= since));
    const lost = (missing.get(st.id) ?? []).filter((i) => asked.some((a) => a.id === i.assignment.id));
    // Work that came after the week closed has no mark in this table, unless a person gave one or the class counts it.
    const counted = scores.filter((s) => s.studentId === st.id && s.kind === kind && !(BY_BOT.has(s.source) && lost.some((i) => i.assignment.id === s.assignmentId)));
    // Work with a mark nobody is told is handed in, no more.
    const mine = counted.filter(isTold);
    /** Nobody marks it: that it is there is all that is waited for. */
    const unmarked = kind === "workbook" && !p.handMarked.holds(classId, week, st.id);
    const onSite = sites.get(kind)?.(st.id) !== undefined;
    /** K12 of a class that is not among the lists sent that week: the children's own pictures are all there is. On Friday its list may still come. */
    const byPictures = o.final && kind === "k12" && p.imports.elsewhere(classId, week, "k12");
    /** On a site nothing is seen to arrive: only its own list says that something was not done. */
    const known = !SITE_KINDS.includes(kind) || onSite || byPictures;
    /** Work he did not receive in a week he saw only a part of: it may have been handed in before he came. */
    const unsure = !SITE_KINDS.includes(kind) && !listed.has(kind) && !sawWork(p, classId, week, st.id, kind);
    const file = o.file?.cells.get(st.id)?.[kind];
    const read = markOf(kind, mine, known && !unsure && lost.length > 0 ? lost.length : undefined);
    const came = subs.filter((s) => s.studentId === st.id && s.assignmentId !== undefined && kindOf.get(s.assignmentId) === kind);
    // A site's own list need not show it: work a colleague says was done counts ("bạn làm bằng tài khoản khác").
    const told = (kind === "k12" || kind === "shadowing") && came.some(isToldOnly) && (read === undefined || read.state === "partial");
    const found: Cell | undefined = told ? { state: "done", text: kind === "k12" ? K12_DONE : "Đã nộp" } : read;
    const name = STAT_NAMES[kind];
    if (file && !(found && ["missing", "handed", "partial"].includes(file.state))) {
      if (unmarked && file.state === "handed") return { state: "done", text: "Đã nộp" };
      if (file.hidden === true) notes.push({ vi: `${name.vi} của ${st.name} trong file ghi “${file.raw}”; {{me}} chưa hiểu nên bảng gửi lớp để “–”.`, en: `${st.name}'s ${name.en} in the file says “${file.raw}”, which I did not understand; the table for the class shows “–”.` });
      return cellOf({ state: file.state, text: file.text, value: file.value, share: file.share, lacks: file.lacks, owner: file.owner });
    }
    if (found) {
      if (file && file.state !== "handed") notes.push({ vi: `${name.vi} của ${st.name}: trong file ghi “${file.raw}”, {{me}} thì có kết quả ${found.text}.`, en: `${st.name}'s ${name.en}: the file says “${file.raw}”, I have the result ${found.text}.` });
      return found;
    }
    if (unmarked && mine.length < counted.length) return { state: "done", text: "Đã nộp" };
    if (since !== undefined && since > sunday) return { state: "none", text: "" };
    if (guessed) return { state: "waiting", text: "", owner: "teacher" };
    if (asked.length === 0) return { state: "none", text: "" };
    if (came.length > 0) {
      // Nobody marks these, nor what came after the week closed: no result is waited for.
      if (unmarked || isBook(kind) || came.every((s) => s.closed)) return { state: "done", text: kind === "k12" ? K12_DONE : "Đã nộp" };
      if (kind === "workbook" || kind === "summary") return { state: "handed", text: "Đã nộp", owner: known ? "teacher" : siteOf(kind) };
      // A picture of K12 shows that the work was done, if not always a mark. Of other pictures nobody could read the site's own list says what it was.
      if (kind === "k12" && !onSite) return { state: "done", text: K12_DONE };
      if (!known) return { state: "handed", text: "Đã nộp", owner: siteOf(kind) };
      notes.push({ vi: `${name.vi} của ${st.name}: em gửi ảnh kết quả mà {{me}} chưa đọc được, danh sách trên trang thì không có.`, en: `${st.name}'s ${name.en}: a result picture came that I could not read, and the site's list has no result.` });
      return { state: "missing", text: missingText(kind) };
    }
    if (p.families.pausedUntil(st.id) !== undefined || (lost.length > 0 && lost.every((i) => i.extended && vnDay(i.dueAt) > sunday))) return { state: "excused", text: "–" };
    if (unsure) return { state: "waiting", text: "", unsure };
    // Not due yet on a Friday.
    if (lost.length === 0) return { state: "waiting", text: "" };
    if (!known) return { state: "waiting", text: "", owner: siteOf(kind) };
    // "Em nộp rồi" about writing, and the page shows no mark: the teacher has not marked it. About K12 nothing else will tell.
    if ((kind === "summary" || byPictures) && claims.some((c) => c.studentId === st.id && c.kind === kind)) return { state: "handed", text: "Đã nộp", ...(byPictures ? {} : { owner: "teacher" as const }) };
    return { state: "missing", text: missingText(kind) };
  };

  const rows = students.map((st) => ({ studentId: st.id, name: st.name, cells: columns.map((k) => cell(st, k)) }));
  const writing = columns.indexOf("summary");
  const col = writing < 0 ? [] : rows.map((r) => r.cells[writing] as Cell).filter((c) => c.state !== "none" && c.state !== "excused");
  if (o.final && col.length > 1 && col.every((c) => c.state === "missing")) {
    notes.push({ vi: "Cột Bài viết: cả lớp chưa có bài nào được chấm trên web, có đúng là chưa em nào nộp không ạ?", en: "The Writing column: nobody's work is marked on the web page; is it right that nobody handed it in?" });
  }
  return { columns, rows, notes: inOne(notes).slice(0, 40) };
}

/** The kinds with cells nobody has filled, by who can fill them. */
export function blanksOf(t: Pick<StatsTable, "columns" | "rows">): { teacher: StatKind[]; k12: boolean; web: boolean } {
  const by = (owner: Owner): StatKind[] => t.columns.filter((_, i) => t.rows.some((r) => r.cells[i]?.owner === owner));
  return { teacher: by("teacher"), k12: by("k12").length > 0, web: by("web").length > 0 };
}

/** What is waited for from a site; the web's by the kind of work, because each has its own page. */
function siteResults(owner: ImportSource, kinds: StatKind[]): Bi {
  if (owner === "k12") return { vi: "TAK12 trên K12", en: "the TAK12 results of K12" };
  const of = listBi(kinds.map((k) => STAT_NAMES[k]));
  return { vi: `điểm ${of.vi} trên web LINGLOT`, en: `the ${of.en} marks of the LINGLOT page` };
}
/** More children than this are said as a number. */
const NAMED_MAX = 5;

/**
 * What is still to come from `owner`, and for whom: "bài Workbook của Lê An, bài viết của 9 bạn", "TAK12 trên K12 của Lê An và Đỗ Đức
 * Minh". Without names where it is everybody's who has such work. Empty when nothing is missing.
 */
export function stillFrom(t: Pick<StatsTable, "columns" | "rows">, owner: Owner): Bi {
  const kinds = t.columns.filter((_, i) => t.rows.some((r) => r.cells[i]?.owner === owner));
  const part = (name: Bi, of: readonly StatKind[]): Bi => {
    const cells = (r: StatsTable["rows"][number]): Cell[] => r.cells.filter((c, i) => of.includes(t.columns[i] as StatKind) && c.state !== "none" && c.state !== "excused");
    const asked = t.rows.filter((r) => cells(r).length > 0);
    const left = asked.filter((r) => cells(r).some((c) => c.owner === owner));
    if (left.length === asked.length) return name;
    const who = left.length > NAMED_MAX ? { vi: `${left.length} bạn`, en: `${left.length} students` } : listBi(left.map((r) => ({ vi: r.name, en: r.name })));
    return { vi: `${name.vi} của ${who.vi}`, en: `${name.en} of ${who.en}` };
  };
  if (kinds.length === 0) return { vi: "", en: "" };
  if (owner !== "teacher") return part(siteResults(owner, kinds), kinds);
  const parts = kinds.map((k) => {
    const name = lower(STAT_NAMES[k].vi);
    return part({ vi: /^(?:vở|bài)/u.test(name) ? name : `bài ${name}`, en: STAT_NAMES[k].en }, [k]);
  });
  return { vi: parts.map((p) => p.vi).join(", "), en: parts.map((p) => p.en).join(", ") };
}

/** What two versions of a table differ in, as "Workbook của Lê An: 8 → 9". */
export function changesOf(a: StatsTable, b: StatsTable): Bi[] {
  const out: Bi[] = [];
  const or = (s: string, empty: string): string => (s === "" ? empty : s);
  for (const r of b.rows) {
    const before = a.rows.find((x) => x.studentId === r.studentId);
    b.columns.forEach((k, i) => {
      const was = before?.cells[a.columns.indexOf(k)]?.text ?? "";
      const is = r.cells[i]?.text ?? "";
      if (was !== is) out.push({ vi: `${STAT_NAMES[k].vi} của ${r.name}: ${or(was, "(trống)")} → ${or(is, "(trống)")}`, en: `${r.name}'s ${STAT_NAMES[k].en}: ${or(was, "(empty)")} → ${or(is, "(empty)")}` });
    });
  }
  return out;
}

// --- praise, and what is still missing ---------------------------------------------------------------------------------------------

/** A result worth a kind word to its child. */
const GOOD = 0.8;
/** The least average of a student named among the best. */
const BEST = 0.7;
const NOT_ALL_WELL = new Set<Cell["state"]>(["missing", "partial", "text", "waiting", "handed", "excused"]);

/**
 * The best one to three students of the week, by the figures alone: everything handed in, then the highest average of their
 * results. Nobody is named when nobody did it all well: praise follows the figures.
 */
export function bestOf(t: Pick<StatsTable, "columns" | "rows">, mute: readonly string[] = []): { studentId: string; name: string; what: string }[] {
  // Where few of those who handed in have a mark, a mark does not say who was best (the one Workbook a teacher marks by hand).
  const says = t.columns.map((_, i) => { const n = (state: Cell["state"]): number => t.rows.filter((r) => r.cells[i]?.state === state).length; return n("mark") > n("done"); });
  return t.rows
    .flatMap((r) => {
      if (mute.includes(r.studentId) || r.cells.some((c) => NOT_ALL_WELL.has(c.state) || c.lacks !== undefined)) return [];
      const shares = r.cells.flatMap((c, i) => (says[i] === true && c.state === "mark" && c.share !== undefined ? [c.share] : []));
      if (shares.length === 0 || avg(shares) < BEST) return [];
      const what = t.columns.flatMap((k, i) => (says[i] === true && r.cells[i]?.state === "mark" ? [`${STAT_NAMES[k].vi} ${r.cells[i]?.text ?? ""}`] : [])).join("; ");
      return [{ studentId: r.studentId, name: r.name, what, share: avg(shares) }];
    })
    .sort((a, b) => b.share - a.share)
    .slice(0, 3)
    .map(({ studentId, name, what }) => ({ studentId, name, what }));
}

/** How many students did everything that was asked of them. */
export const completeCount = (t: Pick<StatsTable, "rows">): number =>
  t.rows.filter((r) => r.cells.some((c) => c.state === "mark" || c.state === "done") && r.cells.every((c) => !NOT_ALL_WELL.has(c.state) && c.lacks === undefined)).length;

/** What one child still lacks (`part`: did only a part of), and what they did best: for the private note. Only what is surely missing. */
export function childOf(t: Pick<StatsTable, "columns" | "rows">, studentId: string): { missing: Bi[]; part: Bi[]; good?: Bi } {
  const missing: Bi[] = [];
  const part: Bi[] = [];
  let good: { name: Bi; share: number } | undefined;
  const cells = t.rows.find((x) => x.studentId === studentId)?.cells ?? [];
  cells.forEach((c, i) => {
    const name = namesOf([t.columns[i] as StatKind]);
    const share = c.share ?? 0;
    if (c.state === "missing") missing.push(name);
    else if (c.state === "partial") part.push(name);
    else if (c.lacks !== undefined) missing.push({ vi: `${c.lacks} bài ${name.vi}`, en: `${c.lacks} ${name.en}` });
    else if (c.state === "mark" && share >= GOOD && share > (good?.share ?? 0)) good = { name, share };
  });
  return { missing, part, ...(good ? { good: good.name } : {}) };
}
