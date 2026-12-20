import { foldVi, type Mode } from "@linglot/core";
import { addDays, vnDay, weekdayOf } from "../domain/calendar.js";
import type { ClassRecord } from "../domain/classes.js";
import { isTemplateCode, markText, readWritten, STAT_KINDS, STAT_NAMES, type Cell, type FileWeek, type StatKind, type StatsTable } from "../domain/stats-table.js";
import { mondayOfIsoWeek } from "../domain/weeks.js";
import { resolveName, type RosterName } from "../matching.js";
import type { ClassSheets } from "./class-sheets.js";
import { a1Of, type SheetCell } from "./client.js";
import { parsePlanTab, weekInHeader } from "./plan-tab.js";

/*
 * The statistics tab of a class's file. Every layout in use is read the same way: a week is known by the dates in its header, a
 * column by the work named in the row below, a student by the name. Weeks may stand side by side or one under the other.
 * Vinh's own tab uses the stacked layout: "Họ và tên | Tuần 24 (14/12 - 20/12/2026)", the work set that week, one row per student.
 */

/** The people's statistics tab goes by one of these names. */
const STATS_TABS = ["thong ke bai tap", "tro giang"];

/** "fix": a column for corrections that does not say of which book; the week's plan decides. */
type ColumnKind = StatKind | "fix";
export type StatsBlock = {
  monday: string;
  number?: number;
  /** 0-based: the row and column of the week's header. The row below names the work. */
  row: number;
  col: number;
  nameCol: number;
  columns: { col: number; kind?: ColumnKind; name: string }[];
  rows: { row: number; name: string }[];
};

/** The kind of homework a column is headed with, in the words the classes use. */
export function columnKind(header: string): ColumnKind | undefined {
  const f = foldVi(header).replace(/\s+/gu, " ").trim();
  const writing = /\b(?:viet|tom tat|writing|essay|letter|email|review|summary)\b/u.test(f);
  const workbook = /\b(?:workbook|work book|wb)\b/u.test(f);
  if (/\b(?:chua|sua|chep lai|corrections?)\b/u.test(f)) return workbook ? "workbook_fix" : writing ? "writing_fix" : "fix";
  if (workbook) return "workbook";
  if (/\b(?:ta\s?)?k\s?12\b|anh\s?k?\s?12\b/u.test(f)) return "k12";
  if (/\bshadow(?:ing)?\b/u.test(f)) return "shadowing";
  if (writing) return "summary";
  if (/\bvo\b|\bnotebook\b/u.test(f)) return "notebook";
  return undefined;
}

const NAME_HEAD = /^(?:ho (?:va )?ten|ten(?: hoc (?:sinh|vien))?|hoc (?:sinh|vien)|full name|name)\b/u;
const PLAN_HEAD = /\bke\s*hoach?\s*tuan\b/u;
const blank = (row: string[] | undefined): boolean => !(row ?? []).some((c) => c.trim() !== "");

/** The weeks of a statistics tab, in the order they stand in it. */
export function parseStatsTab(rows: string[][], today: string): StatsBlock[] {
  let expected: string | undefined;
  const heads = rows.map((row) =>
    row.flatMap((c, col) => {
      const w = weekInHeader(c, today, expected);
      if (w) expected = addDays(w.monday, 7);
      return w ? [{ ...w, col }] : [];
    }),
  );
  return rows.flatMap((row, i): StatsBlock[] => {
    const weeks = heads[i] ?? [];
    const first = weeks[0];
    if (!first) return [];
    const work = rows[i + 1] ?? [];
    const named = [row, work].map((r) => r.findIndex((c) => NAME_HEAD.test(foldVi(c).trim()))).find((c) => c >= 0);
    const nameCol = named !== undefined && named < first.col ? named : Math.max(0, first.col - 1);
    const students: StatsBlock["rows"] = [];
    for (let r = i + 2, gap = 0; r < rows.length && (heads[r] ?? []).length === 0 && gap < 3; r++) {
      if (blank(rows[r])) {
        gap++;
        continue;
      }
      // Another table (the plan's copy in Vinh's own tab) holds none of this one's students.
      if (PLAN_HEAD.test(foldVi((rows[r] as string[]).join(" ")))) break;
      gap = 0;
      const name = (rows[r]?.[nameCol] ?? "").trim();
      if (name !== "") students.push({ row: r, name });
    }
    return weeks.map((w, n) => {
      const end = weeks[n + 1]?.col ?? Math.max(work.length, w.col + 1);
      const columns: StatsBlock["columns"] = [];
      for (let col = w.col; col < end; col++) {
        const name = (work[col] ?? "").normalize("NFC").replace(/\s+/gu, " ").trim();
        const kind = columnKind(name);
        if (name !== "") columns.push({ col, name, ...(kind === undefined ? {} : { kind }) });
      }
      return { monday: w.monday, ...(w.number === undefined ? {} : { number: w.number }), row: i, col: w.col, nameCol, columns, rows: students };
    });
  });
}

/** The column of a kind in a week's block. "Bài chữa" alone is the one correction book the plan set; without a word of the plan, the corrected writing. */
function columnOf(b: StatsBlock, kind: StatKind, planned: readonly StatKind[]): number | undefined {
  const own = b.columns.find((c) => c.kind === kind)?.col;
  if (own !== undefined || (kind !== "workbook_fix" && kind !== "writing_fix")) return own;
  const set = (["workbook_fix", "writing_fix"] as const).filter((k) => planned.includes(k));
  const meant = set.length === 0 ? "writing_fix" : set.length === 1 ? set[0] : undefined;
  return meant === kind ? b.columns.find((c) => c.kind === "fix")?.col : undefined;
}

/** The student a row of the file is: the name without its number, notes in brackets, or "chuyển lớp … sang". */
function studentOf(written: string, roster: RosterName[]): RosterName | undefined {
  const name = written.normalize("NFC").replace(/\([^)]*\)?/gu, " ").replace(/^\s*\d+\s*[.)-]?\s*/u, "").replace(/\s(?:chuyển|nhận)\s.*$/iu, "").trim();
  const r = name === "" ? undefined : resolveName(name, roster);
  return r?.ok === true ? r.student : undefined;
}

type Sheets = Pick<ClassSheets, "readTabs" | "ownTab" | "isOwn" | "mayWrite" | "writeBlock" | "writeCells">;
export type StatsTabDeps = { sheets: Sheets; roster: RosterName[]; now: Date };
type Tab = { title: string; rows: string[][]; blocks: StatsBlock[]; own: boolean };

async function tabsOf(d: StatsTabDeps, classId: string): Promise<Tab[] | undefined> {
  const own = d.sheets.ownTab(classId);
  const tabs = await d.sheets.readTabs(classId, [...STATS_TABS, own]);
  if (!tabs) return undefined;
  const people = STATS_TABS.map((t) => tabs.get(t)).find((t) => t !== undefined);
  return [people, tabs.get(own)].flatMap((t, i) => (t ? [{ ...t, blocks: parseStatsTab(t.rows, vnDay(d.now)), own: i === 1 }] : []));
}

const blockOf = (blocks: StatsBlock[], monday: string): StatsBlock | undefined => blocks.filter((b) => b.monday === monday).at(-1);
const lastBefore = (blocks: StatsBlock[], monday: string): StatsBlock | undefined =>
  blocks.filter((b) => b.monday < monday).sort((a, b) => a.monday.localeCompare(b.monday)).at(-1);

/**
 * What people wrote in the file for a week: the teachers' tab first, then their changes in Vinh's own tab. Cells Vinh filled
 * himself are left out: the stores know better. `planned`: the kinds the plan set. Undefined when the class has no file.
 */
async function read(d: StatsTabDeps, classId: string, isoWeek: string, planned: readonly StatKind[]): Promise<FileWeek | undefined> {
  const tabs = await tabsOf(d, classId);
  if (!tabs) return undefined;
  const monday = mondayOfIsoWeek(isoWeek);
  const file: FileWeek = { cells: new Map(), columns: [], before: [] };
  for (const t of tabs) {
    if (!t.own) file.before = STAT_KINDS.filter((k) => lastBefore(t.blocks, monday)?.columns.some((c) => c.kind === k));
    const b = blockOf(t.blocks, monday);
    if (!b) continue;
    const codes = t.rows.some((r) => r.some(isTemplateCode));
    for (const r of b.rows) {
      const student = studentOf(r.name, d.roster);
      if (!student) continue;
      const cells = file.cells.get(student.id) ?? {};
      file.cells.set(student.id, cells);
      for (const kind of STAT_KINDS) {
        const col = columnOf(b, kind, planned);
        const raw = col === undefined ? "" : (t.rows[r.row]?.[col] ?? "");
        if (col === undefined || cells[kind] !== undefined || raw.trim() === "" || d.sheets.isOwn(classId, t.title, a1Of(r.row + 1, col + 1), raw)) continue;
        const w = readWritten(kind, raw, { codes });
        if (!w) continue;
        cells[kind] = w;
        if (!file.columns.includes(kind)) file.columns.push(kind);
      }
    }
  }
  return file;
}

// --- writing ---------------------------------------------------------------------------------------------------------------------

const ddmm = (date: string): string => `${date.slice(8)}/${date.slice(5, 7)}`;

/** The week's number: counted on from the tab's last week; else the plan's number of that week; else from the class's first day. */
function weekNumber(blocks: StatsBlock[], plan: number | undefined, cls: Pick<ClassRecord, "startDate">, monday: string): number {
  const weeksFrom = (a: string): number => Math.round((Date.parse(monday) - Date.parse(a)) / (7 * 86_400_000));
  const last = lastBefore(blocks.filter((b) => b.number !== undefined), monday);
  if (last?.number !== undefined) return last.number + weeksFrom(last.monday);
  if (plan !== undefined) return plan;
  return cls.startDate === undefined ? 1 : Math.max(1, weeksFrom(addDays(cls.startDate, 1 - weekdayOf(cls.startDate))) + 1);
}

/** A cell as the file keeps it: marks as numbers, so a sheet never takes one for a date. Blank while nothing is certain; "not handed in" only once the week is over. */
function sheetValue(kind: StatKind, c: Cell | undefined, o: { own: boolean; final: boolean }): string | number {
  if (c?.state === "mark") {
    if (c.value === undefined || c.lacks !== undefined) return c.text;
    return kind === "shadowing" && o.own ? `${markText(c.value)}%` : c.value;
  }
  if (c?.state === "done" || c?.state === "partial") return c.text;
  return o.final && (c?.state === "missing" || c?.state === "excused") ? c.text : "";
}

/** `final`: the week is over, so what is missing is written too. */
export type StatsWrite = { feature: string; mode: Mode; final: boolean };

/**
 * Puts the week's table into the file: Vinh's own tab always, the teachers' tab where the class allows it. Each cell goes
 * where its week, its work and its student are; a person's cell is never changed. A week that is not there yet is added in the
 * tab's own way: below the last one, or beside it where the weeks stand side by side.
 */
async function write(d: StatsTabDeps, cls: Pick<ClassRecord, "id" | "startDate">, isoWeek: string, table: StatsTable, o: StatsWrite): Promise<void> {
  const tabs = await tabsOf(d, cls.id);
  if (!tabs) return;
  const monday = mondayOfIsoWeek(isoWeek);
  const people = tabs.find((t) => !t.own);
  const own = tabs.find((t) => t.own) ?? { title: d.sheets.ownTab(cls.id), rows: [], blocks: [], own: true };
  for (const t of [own, ...(people && d.sheets.mayWrite(cls.id, people.title) ? [people] : [])]) {
    let at: Tab | undefined = t;
    if (!blockOf(t.blocks, monday)) {
      // A tab of the teachers without one readable week: there is no layout to follow, so nothing is added.
      if (!t.own && t.blocks.length === 0) continue;
      const plan = (await d.sheets.readTabs(cls.id, ["ke hoach"]))?.get("ke hoach")?.rows;
      const planned = plan === undefined ? undefined : parsePlanTab(plan, vnDay(d.now)).weeks.find((w) => w.monday === monday)?.number;
      const number = weekNumber(people && people.blocks.length > 0 ? people.blocks : t.blocks, planned, cls, monday);
      if (!(await addWeek(d, cls.id, t, monday, number, table, o))) continue;
      at = (await tabsOf(d, cls.id))?.find((x) => x.own === t.own);
    }
    const block = at && blockOf(at.blocks, monday);
    if (at && block) await fill(d, cls.id, at, block, table, isoWeek, o);
  }
}

/** Adds the week's header and its row of work. False when nothing was written (a draft, a queued write). */
async function addWeek(d: StatsTabDeps, classId: string, t: Tab, monday: string, number: number, table: StatsTable, o: StatsWrite): Promise<boolean> {
  const last = lastBefore(t.blocks, monday) ?? t.blocks.at(-1);
  // The class's own words for the work ("Tiếng Anh K12"), where it has some.
  const work = table.columns.map((k) => (t.own ? undefined : last?.columns.find((c) => c.kind === k)?.name) ?? STAT_NAMES[k].vi);
  const header = `Tuần ${number} (${ddmm(monday)} - ${ddmm(addDays(monday, 6))}/${addDays(monday, 6).slice(0, 4)})`;
  if (last && t.blocks.some((b) => b !== last && b.row === last.row)) {
    const col = Math.max(t.rows[last.row]?.length ?? 0, t.rows[last.row + 1]?.length ?? 0);
    const cells: SheetCell[] = [{ a1: a1Of(last.row + 1, col + 1), value: header }, ...work.map((value, i) => ({ a1: a1Of(last.row + 2, col + 1 + i), value }))];
    return (await d.sheets.writeCells(classId, t.title, cells, { feature: o.feature, mode: o.mode, label: `stats-week:${monday}` })).state === "done";
  }
  const marks = table.rows.map((r) => table.columns.map((k, i) => sheetValue(k, r.cells[i], { own: t.own, final: o.final })));
  const out = await d.sheets.writeBlock(classId, { tab: t.title, header, col: t.own ? 1 : (last?.col ?? 1), rows: [work, ...marks] }, o);
  return out.state === "done";
}

async function fill(d: StatsTabDeps, classId: string, t: Tab, b: StatsBlock, table: StatsTable, isoWeek: string, o: StatsWrite): Promise<void> {
  const cells: SheetCell[] = [];
  const put = (row: number, col: number, value: string | number): void => {
    if (value !== "" && (t.rows[row]?.[col] ?? "") !== String(value)) cells.push({ a1: a1Of(row + 1, col + 1), value });
  };
  const at = new Map<string, number>();
  for (const r of b.rows) {
    const s = studentOf(r.name, d.roster);
    if (s && !at.has(s.id)) at.set(s.id, r.row);
  }
  if (b.rows.length === 0) {
    // The week was just added: its marks stand in the order of the class list, and the names are still to come.
    put(b.row, b.nameCol, "Họ và tên");
    table.rows.forEach((r, i) => {
      at.set(r.studentId, b.row + 2 + i);
      put(b.row + 2 + i, b.nameCol, r.name);
    });
  } else {
    let next = Math.max(...b.rows.map((r) => r.row)) + 1;
    for (const r of table.rows) {
      // Somebody new goes under the last name, while a free row still keeps the next table apart.
      if (at.has(r.studentId) || !blank(t.rows[next]) || !blank(t.rows[next + 1])) continue;
      at.set(r.studentId, next);
      put(next, b.nameCol, r.name);
      next++;
    }
  }
  let free = Math.max(b.col, ...b.columns.map((c) => c.col + 1));
  table.columns.forEach((k, i) => {
    let col = columnOf(b, k, table.columns);
    if (col === undefined && t.own) {
      col = free++;
      put(b.row + 1, col, STAT_NAMES[k].vi);
    }
    if (col === undefined) return;
    for (const r of table.rows) {
      const row = at.get(r.studentId);
      if (row !== undefined) put(row, col, sheetValue(k, r.cells[i], { own: t.own, final: o.final }));
    }
  });
  if (cells.length > 0) await d.sheets.writeCells(classId, t.title, cells, { feature: o.feature, mode: o.mode, label: `stats:${isoWeek}` });
}

/** The statistics tab of a class's file: what people wrote in it for a week, and the week's table written into it. */
export const statsTab = { read, write };
