import { foldVi, type FeatureDb, type Mode } from "@linglot/core";
import { addDays, vnDay, weekdayOf } from "../domain/calendar.js";
import type { ClassRecord } from "../domain/classes.js";
import { isTemplateCode, readWritten, STAT_KINDS, STAT_NAMES, type Cell, type FileWeek, type StatKind, type StatsTable, type Written } from "../domain/stats-table.js";
import { mondayOfIsoWeek } from "../domain/weeks.js";
import { resolveName, type RosterName } from "../matching.js";
import type { ClassSheets, WriteOutcome } from "./class-sheets.js";
import { a1Of, type SheetCell, type SheetLook } from "./client.js";
import { parsePlanTab, stageIn, weekInHeader, type PlanWeek } from "./plan-tab.js";

/*
 * The statistics tab of a class's file. Every layout in use is read the same way: a week is known by the dates in its header, a
 * column by the work named in the row below, a student by the name. Weeks may stand side by side or one under the other.
 * Vinh writes in his own tab only, a copy of the teachers' the staff made for him: a new week looks like the one before it. The
 * teachers' tab is only read.
 */

/** The people's statistics tab goes by one of these names. */
const STATS_TABS = ["thong ke bai tap", "tro giang"];

/** "fix": a column for corrections that does not say of which book; the week's plan decides. */
type ColumnKind = StatKind | "fix";
type StatsBlock = {
  monday: string;
  number?: number;
  /** The stage its number counts in, where the header names one: "ĐỢT 2". */
  stage?: string;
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

/** The kinds of work the class keeps statistics of, by the headings that stand in what he wrote into its file. */
export function headingsOf(db: Pick<FeatureDb, "prepare">, classId: string): Set<ColumnKind> {
  const values = (db.prepare("SELECT DISTINCT value FROM p_linglot_sheet_cells WHERE class_id = ? AND length(value) <= 40").all(classId) as { value: string }[]).map((r) => r.value);
  // A plan's cell ("Nộp vở chép của tuần trước") begins with what is to be done.
  return new Set(values.filter((v) => !/^\s*(?:n[oộạ]p|nh[aậ]n|l[aà]m|học|bổ sung)(?!\p{L})/iu.test(v)).flatMap((v) => columnKind(v) ?? []));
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
      return { monday: w.monday, ...(w.number === undefined ? {} : { number: w.number }), ...(w.stage === undefined ? {} : { stage: w.stage }), row: i, col: w.col, nameCol, columns, rows: students };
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
const studentOf = (written: string, roster: RosterName[]): ReturnType<typeof resolveName<RosterName>> =>
  resolveName(written.normalize("NFC").replace(/\([^)]*\)?/gu, " ").replace(/^\s*\d+\s*[.)-]?\s*/u, "").replace(/\s(?:chuyển|nhận)\s.*$/iu, "").trim(), roster);

/**
 * The students of a week's rows. A short name two of them share is settled by the teachers' tab, whose copy his is: it may have the
 * full name in the same row. `unclear`: those a row may still mean; nothing is written for them. `again`: further rows of somebody who
 * has one above.
 */
function studentsIn(b: StatsBlock, roster: RosterName[], people?: Tab): { rows: Map<string, number>; unclear: Set<string>; again: number[] } {
  const rows = new Map<string, number>();
  const again: number[] = [];
  const unclear = new Set<string>();
  for (const r of b.rows) {
    let s = studentOf(r.name, roster);
    if (!s.ok && s.options.length > 1) {
      const full = people?.blocks.flatMap((x) => x.rows).find((x) => x.row === r.row)?.name;
      const known = full === undefined ? undefined : studentOf(full, s.options);
      if (known?.ok) s = known;
      else for (const o of s.options) unclear.add(o.id);
    }
    if (!s.ok) continue;
    if (rows.has(s.student.id)) again.push(r.row);
    else rows.set(s.student.id, r.row);
  }
  for (const id of rows.keys()) unclear.delete(id);
  return { rows, unclear, again };
}

type Sheets = Pick<ClassSheets, "readTabs" | "ownTab" | "isOwn" | "writeBlock" | "writeCells">;
export type StatsTabDeps = { sheets: Sheets; roster: RosterName[]; now: Date };
type Tab = { title: string; rows: string[][]; blocks: StatsBlock[]; own: boolean };
const PLAN_TAB = "ke hoach";

/** The teachers' tab and Vinh's own; `plan`: the weeks of the plan too, when they are asked for. */
async function tabsOf(d: StatsTabDeps, classId: string, o: { plan?: boolean } = {}): Promise<{ tabs: Tab[]; plan: PlanWeek[] } | undefined> {
  const own = d.sheets.ownTab(classId);
  const found = await d.sheets.readTabs(classId, [...STATS_TABS, own, ...(o.plan === true ? [PLAN_TAB] : [])]);
  if (!found) return undefined;
  const today = vnDay(d.now);
  const people = STATS_TABS.map((t) => found.get(t)).find((t) => t !== undefined && t.title !== found.get(own)?.title);
  const plan = found.get(PLAN_TAB);
  return {
    tabs: [people, found.get(own)].flatMap((t, i) => (t ? [{ ...t, blocks: parseStatsTab(t.rows, today), own: i === 1 }] : [])),
    plan: plan ? parsePlanTab(plan.rows, today, { joined: plan.joined }).weeks : [],
  };
}

const blockOf = (blocks: StatsBlock[], monday: string): StatsBlock | undefined => blocks.filter((b) => b.monday === monday).at(-1);
const lastBefore = (blocks: StatsBlock[], monday: string): StatsBlock | undefined =>
  blocks.filter((b) => b.monday < monday).sort((a, b) => a.monday.localeCompare(b.monday)).at(-1);

/**
 * What people wrote in the file for a week: the teachers' tab first, then their changes in Vinh's own tab. Cells Vinh filled
 * himself are left out: the stores know better. `planned`: the kinds the plan set. Undefined when the class has no file.
 */
async function read(d: StatsTabDeps, classId: string, isoWeek: string, planned: readonly StatKind[]): Promise<FileWeek | undefined> {
  const tabs = (await tabsOf(d, classId))?.tabs;
  if (!tabs) return undefined;
  const monday = mondayOfIsoWeek(isoWeek);
  const people = tabs.find((t) => !t.own);
  const last = tabs.map((t) => lastBefore(t.blocks, monday)).find((b) => b !== undefined);
  const file: FileWeek = { cells: new Map(), columns: [], before: STAT_KINDS.filter((k) => last?.columns.some((c) => c.kind === k)) };
  for (const t of tabs) {
    const b = blockOf(t.blocks, monday);
    if (!b) continue;
    const codes = t.rows.some((r) => r.some(isTemplateCode));
    for (const [student, row] of studentsIn(b, d.roster, t.own ? people : undefined).rows) {
      const cells = file.cells.get(student) ?? {};
      file.cells.set(student, cells);
      for (const kind of STAT_KINDS) {
        const col = columnOf(b, kind, planned);
        const raw = col === undefined ? "" : (t.rows[row]?.[col] ?? "");
        if (col === undefined || cells[kind] !== undefined || raw.trim() === "" || d.sheets.isOwn(classId, t.title, a1Of(row + 1, col + 1), raw)) continue;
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

const dm = (date: string): string => `${Number(date.slice(8))}/${Number(date.slice(5, 7))}`;

/**
 * The header of a week: named as the teachers' tab names it, or as a plan that counts by stages does ("ĐỢT 2: TUẦN 1"). Otherwise it is counted
 * on from the last week there is, in his own tab first; else by the plan's number of that week; else from the class's first day.
 */
function headerOf(own: StatsBlock[], people: StatsBlock[], plan: PlanWeek | undefined, cls: Pick<ClassRecord, "startDate">, monday: string): string {
  const weeksFrom = (a: string): number => Math.round((Date.parse(monday) - Date.parse(a)) / (7 * 86_400_000));
  const numbered = (blocks: StatsBlock[]): StatsBlock[] => blocks.filter((b) => b.number !== undefined);
  const theirs = blockOf(numbered(people), monday);
  const planned = plan === undefined ? undefined : stageIn(plan.header);
  const last = lastBefore(numbered(own), monday) ?? lastBefore(numbered(people), monday);
  const { stage, number }: { stage?: string | undefined; number?: number | undefined } =
    theirs ??
    (planned !== undefined && plan?.number !== undefined ? { stage: planned, number: plan.number } : undefined) ??
    (last?.number !== undefined ? { stage: last.stage, number: last.number + weeksFrom(last.monday) } : undefined) ??
    { number: plan?.number ?? (cls.startDate === undefined ? 1 : Math.max(1, weeksFrom(addDays(cls.startDate, 1 - weekdayOf(cls.startDate))) + 1)) };
  const week = `Tuần ${number ?? 1} (${dm(monday)} - ${dm(addDays(monday, 6))})`;
  return stage === undefined ? week : `${stage}: ${stage === stage.toUpperCase() ? week.toUpperCase() : week}`;
}

/** A cell people filled, as it reads and where it stands. */
type Sample = { a1: string; raw: string; w: Written };
/** What the tab's cells say for each kind of work, the newest week first. */
type Samples = Partial<Record<StatKind, Sample[]>>;

function samplesOf(t: Tab): Samples {
  const out: Samples = {};
  for (const b of [...t.blocks].sort((x, y) => y.monday.localeCompare(x.monday))) {
    for (const c of b.columns) {
      const kind = c.kind === "fix" ? "writing_fix" : c.kind;
      if (kind === undefined) continue;
      for (const r of b.rows) {
        const raw = (t.rows[r.row]?.[c.col] ?? "").trim();
        const w = readWritten(kind, raw);
        if (w) (out[kind] ??= []).push({ a1: a1Of(r.row + 1, c.col + 1), raw, w });
      }
    }
  }
  return out;
}

/** A plain figure that shows the mark itself: not a date's long number, not a percentage kept as a fraction. */
const isFigure = (s: Sample): boolean => s.w.value !== undefined && /^\d{1,3}(?:[.,]\d+)?$/u.test(s.raw) && Math.abs(Number(s.raw.replace(",", ".")) - s.w.value) < 0.01;
/** Of cells that say the same, the newest with the word the class uses most. */
function usual(cells: Sample[]): Sample | undefined {
  const times = (s: Sample): number => cells.filter((x) => x.raw === s.raw).length;
  return cells.length === 0 ? undefined : cells.reduce((best, s) => (times(s) > times(best) ? s : best));
}
/** "Handed in" says no more than that: not "in full", which only a teacher can say. */
const FULL = /\bdu\b/u;
const isDone = (s: Sample): boolean => s.w.state === "done" && s.w.text === "Đã nộp" && !FULL.test(foldVi(s.raw)) && isPlain(s);
/** A word alone: a figure or a note in brackets beside it belongs to that one child. */
const isPlain = (s: Sample): boolean => s.w.hidden !== true && !/[\d(]/u.test(s.raw);
const same = (kind: StatKind): StatKind[] => [kind, ...STAT_KINDS.filter((k) => k !== kind)];

/**
 * A result as the class writes it. A state takes the word and the look of a cell of the tab that says the same ("Done" where the
 * class writes Done, with its colour and dropdown); a mark is a number that looks like the marks of that work. Undefined while
 * nothing is certain; "not handed in" only once the week is over.
 */
function wordFor(samples: Samples, kind: StatKind, c: Cell | undefined, final: boolean): Pick<SheetCell, "value" | "like"> | undefined {
  if (c === undefined || c.text === "" || (c.state !== "mark" && c.state !== "done" && c.state !== "partial" && c.state !== "handed" && !(final && (c.state === "missing" || c.state === "excused")))) return undefined;
  if (c.state === "mark" && c.value !== undefined && c.lacks === undefined) {
    const like = samples[kind]?.find(isFigure)?.a1;
    return like !== undefined ? { value: c.value, like } : { value: kind === "shadowing" ? c.text : c.value };
  }
  const says = (s: Sample): boolean =>
    c.text === "Đã nộp" ? isDone(s) : s.w.state === c.state && isPlain(s) && (c.state === "missing" || s.w.text === c.text);
  const like = same(kind).map((k) => usual((samples[k] ?? []).filter(says))).find((s) => s !== undefined);
  return like === undefined ? { value: c.text } : { value: like.raw, like: like.a1 };
}

/** `final`: the week is over, so what is missing is written too. */
type StatsWrite = { feature: string; mode: Mode; final: boolean };
/** The name under which the week's cells are kept in the record of what was written (`ClassSheets.writtenAt`). */
export const statsLabel = (isoWeek: string): string => `stats:${isoWeek}`;
/** How a write of the week ended; `unclear`: students whose row nobody can tell from another's, so nothing was written for them. */
export type StatsWritten = { state: WriteOutcome["state"]; unclear: string[] };

/**
 * Puts the week's table into Vinh's own tab. Each cell goes where its week, its work and its student are; a person's cell is never
 * changed. A week that is not there yet is added in the tab's own way: beside the last one, or below it where the weeks are stacked.
 */
async function write(d: StatsTabDeps, cls: Pick<ClassRecord, "id" | "startDate">, isoWeek: string, table: StatsTable, o: StatsWrite): Promise<StatsWritten> {
  const file = await tabsOf(d, cls.id, { plan: true });
  if (!file) return { state: "skipped", unclear: [] };
  const monday = mondayOfIsoWeek(isoWeek);
  const people = file.tabs.find((t) => !t.own);
  let own: Tab | undefined = file.tabs.find((t) => t.own) ?? { title: d.sheets.ownTab(cls.id), rows: [], blocks: [], own: true };
  const header = headerOf(own.blocks, people?.blocks ?? [], file.plan.find((w) => w.monday === monday), cls, monday);
  let looks: ((b: StatsBlock) => SheetLook[]) | undefined;
  if (!blockOf(own.blocks, monday)) {
    // An older week is not squeezed in between or put behind the newer ones.
    if (own.blocks.some((b) => b.monday > monday)) return { state: "skipped", unclear: [] };
    const added = await addWeek(d, cls.id, own, people, monday, header, table, o);
    if (added.state !== "done") return { state: added.state, unclear: [] };
    looks = added.looks;
    own = (await tabsOf(d, cls.id))?.tabs.find((x) => x.own);
  }
  const block = own && blockOf(own.blocks, monday);
  return own && block ? fill(d, cls.id, own, people, block, header, table, isoWeek, o, looks?.(block) ?? []) : { state: "skipped", unclear: [] };
}

/** The new week's columns: the teachers' for that week where they have made it, else those of the week before, and whatever the table has beyond them. */
function columnsFor(own: Tab, people: Tab | undefined, monday: string, table: StatsTable): { name: string; kind?: ColumnKind | undefined }[] {
  const theirs = people && blockOf(people.blocks, monday);
  const before = lastBefore(own.blocks, monday) ?? (people && lastBefore(people.blocks, monday));
  const model = theirs ?? before;
  const columns = (model?.columns ?? []).filter((c) => theirs !== undefined || c.kind !== undefined);
  return [
    // In the words of his own tab, where it has some.
    ...columns.map((c) => ({ kind: c.kind, name: (c.kind === undefined ? undefined : before?.columns.find((x) => x.kind === c.kind)?.name) ?? c.name })),
    ...table.columns.filter((k) => model === undefined || columnOf(model, k, table.columns) === undefined).map((k) => ({ kind: k, name: STAT_NAMES[k].vi })),
  ];
}

/**
 * The cell whose look the empty cells for this kind of work take over: a mark or "handed in" looks as usual; a cell for something missing may
 * be coloured by hand.
 */
function usualLook(samples: Samples, kind: ColumnKind | undefined): string | undefined {
  const k = kind === "fix" ? "writing_fix" : kind;
  const filled = (k === undefined ? undefined : samples[k]) ?? [];
  return (filled.find(isFigure) ?? usual(filled.filter(isDone)) ?? usual(filled.filter((s) => s.w.state === "mark" && isPlain(s))))?.a1;
}

/** The look of a new week: its header, its work and its empty cells are those of the week before it. */
function looksOf(own: Tab, last: StatsBlock, at: { row: number; col: number; nameCol: number }, columns: { kind?: ColumnKind | undefined }[], bottom: number): SheetLook[] {
  const cell = (row: number, col: number): string => a1Of(row + 1, col + 1);
  const samples = samplesOf(own);
  const first = last.rows[0]?.row ?? last.row + 2;
  const end = at.col + columns.length - 1;
  const names = at.row === last.row ? [] : [
    { from: cell(last.row, last.nameCol), to: cell(at.row, at.nameCol) },
    { from: cell(last.row + 1, last.nameCol), to: cell(at.row + 1, at.nameCol) },
    { from: cell(first, last.nameCol), to: `${cell(at.row + 2, at.nameCol)}:${cell(bottom, at.nameCol)}` },
  ];
  return [
    ...names,
    { from: cell(last.row, last.col), to: `${cell(at.row, at.col)}:${cell(at.row, end)}`, ...(columns.length > 1 ? { merge: true as const } : {}) },
    { from: cell(last.row + 1, last.columns[0]?.col ?? last.col), to: `${cell(at.row + 1, at.col)}:${cell(at.row + 1, end)}` },
    ...columns.map(({ kind }, i): SheetLook => {
      const before = last.columns.find((c) => c.kind === kind) ?? last.columns[0];
      return { from: usualLook(samples, kind) ?? cell(first, before?.col ?? last.col), to: `${cell(at.row + 2, at.col + i)}:${cell(bottom, at.col + i)}` };
    }),
  ];
}

/** Adds the week's header and its row of work. `looks`: what a week below the last still needs. */
async function addWeek(d: StatsTabDeps, classId: string, t: Tab, people: Tab | undefined, monday: string, header: string, table: StatsTable, o: StatsWrite): Promise<{ state: WriteOutcome["state"]; looks?: (b: StatsBlock) => SheetLook[] }> {
  const last = lastBefore(t.blocks, monday) ?? t.blocks.at(-1);
  const columns = columnsFor(t, people, monday, table);
  // Weeks stand side by side when any two of them do: the last one may be the first of a second row of weeks.
  if (last && t.blocks.some((a) => t.blocks.some((b) => a !== b && a.row === b.row))) {
    // To the right of everything in these rows, a note beside the last week included.
    const bottom = Math.max(last.row + 2, ...last.rows.map((r) => r.row));
    const col = Math.max(...t.rows.slice(last.row, bottom + 1).map((r) => r.length));
    const cells: SheetCell[] = [{ a1: a1Of(last.row + 1, col + 1), value: header }, ...columns.map((c, i) => ({ a1: a1Of(last.row + 2, col + 1 + i), value: c.name }))];
    const looks = looksOf(t, last, { row: last.row, col, nameCol: last.nameCol }, columns, bottom);
    return { state: (await d.sheets.writeCells(classId, t.title, cells, { feature: o.feature, mode: o.mode, label: `stats-week:${monday}`, looks })).state };
  }
  const out = await d.sheets.writeBlock(classId, { tab: t.title, header, col: last?.col ?? 1, rows: [columns.map((c) => c.name)] }, o);
  return { state: out.state, ...(last ? { looks: (b: StatsBlock) => looksOf(t, last, b, columns, b.row + 1 + table.rows.length) } : {}) };
}

/**
 * The rows he added himself, now (`names`) or before without all this, made to look like the rows above them: the next number, the name and
 * the week's cells. A number beside the names is counted on only where the row above has one.
 */
function dressed(d: StatsTabDeps, classId: string, t: Tab, b: StatsBlock, names: Map<number, string>, samples: Samples): { cells: SheetCell[]; looks: SheetLook[] } {
  const at = (row: number, col: number): string => a1Of(row + 1, col + 1);
  const text = (row: number, col: number): string => (t.rows[row]?.[col] ?? "").trim();
  const cells: SheetCell[] = [];
  const looks: SheetLook[] = [];
  let model = b.rows[0]?.row ?? 0;
  let no: number | undefined;
  for (const row of [...b.rows.map((r) => r.row), ...names.keys()]) {
    const number = b.nameCol === 0 ? "" : text(row, b.nameCol - 1);
    const added = names.get(row);
    if (added === undefined && (number !== "" || no === undefined || !d.sheets.isOwn(classId, t.title, at(row, b.nameCol), t.rows[row]?.[b.nameCol] ?? ""))) {
      model = row;
      no = /^\d{1,3}$/u.test(number) ? Number(number) : undefined;
      continue;
    }
    if (no !== undefined && number === "") cells.push({ a1: at(row, b.nameCol - 1), value: ++no, like: at(model, b.nameCol - 1) });
    if (added !== undefined) cells.push({ a1: at(row, b.nameCol), value: added });
    looks.push({ from: at(model, b.nameCol), to: at(row, b.nameCol) }, ...b.columns.map((c) => ({ from: usualLook(samples, c.kind) ?? at(model, c.col), to: at(row, c.col) })));
  }
  return { cells, looks };
}

async function fill(d: StatsTabDeps, classId: string, t: Tab, people: Tab | undefined, b: StatsBlock, header: string, table: StatsTable, isoWeek: string, o: StatsWrite, looks: SheetLook[]): Promise<StatsWritten> {
  const cells: SheetCell[] = [];
  const samples = samplesOf(t);
  const put = (row: number, col: number, c: Pick<SheetCell, "value" | "like">): void => {
    if (c.value !== "" && (t.rows[row]?.[col] ?? "") !== String(c.value)) cells.push({ a1: a1Of(row + 1, col + 1), ...c });
  };
  const isHis = (row: number, col: number): boolean => col >= 0 && d.sheets.isOwn(classId, t.title, a1Of(row + 1, col + 1), t.rows[row]?.[col] ?? "");
  // His own header follows the name people give the week; one that somebody typed stays.
  if (isHis(b.row, b.col)) put(b.row, b.col, { value: header });
  const { rows: at, unclear, again } = studentsIn(b, d.roster, people);
  // A row he added for somebody who stands above, under a longer name he did not know then, goes again with what he wrote in it.
  for (const row of again.filter((r) => isHis(r, b.nameCol))) {
    for (const col of [b.nameCol - 1, b.nameCol, ...b.columns.map((c) => c.col)]) if (isHis(row, col)) cells.push({ a1: a1Of(row + 1, col + 1), value: "" });
  }
  if (b.rows.length === 0) {
    // A week just added below the others: the names are still to come.
    put(b.row, b.nameCol, { value: "Họ và tên" });
    table.rows.forEach((r, i) => {
      at.set(r.studentId, b.row + 2 + i);
      put(b.row + 2 + i, b.nameCol, { value: r.name });
    });
  } else {
    let next = Math.max(...b.rows.map((r) => r.row)) + 1;
    const names = new Map<number, string>();
    for (const r of table.rows) {
      // Somebody new goes under the last name, while a free row still keeps the next table apart.
      if (at.has(r.studentId) || unclear.has(r.studentId) || !blank(t.rows[next]) || !blank(t.rows[next + 1])) continue;
      at.set(r.studentId, next);
      names.set(next++, r.name);
    }
    const rows = dressed(d, classId, t, b, names, samples);
    cells.push(...rows.cells);
    looks = [...looks, ...rows.looks];
  }
  let free = Math.max(b.col, ...b.columns.map((c) => c.col + 1));
  table.columns.forEach((k, i) => {
    let col = columnOf(b, k, table.columns);
    if (col === undefined) {
      // Work the week has no column for yet; none is made where something already stands: the next week, a teacher's own notes.
      if (t.rows.slice(b.row, Math.max(b.row + 2, ...at.values()) + 1).some((r) => (r[free] ?? "").trim() !== "")) return;
      col = free++;
      put(b.row + 1, col, { value: STAT_NAMES[k].vi, ...(b.columns[0] ? { like: a1Of(b.row + 2, b.columns[0].col + 1) } : {}) });
    }
    for (const r of table.rows) {
      const row = at.get(r.studentId);
      const said = wordFor(samples, k, r.cells[i], o.final);
      if (row === undefined) continue;
      if (said) put(row, col, said);
      // What he wrote there no longer holds (a list taken back, work moved to another week).
      else if (isHis(row, col)) cells.push({ a1: a1Of(row + 1, col + 1), value: "" });
    }
  });
  const out = cells.length > 0 ? await d.sheets.writeCells(classId, t.title, cells, { feature: o.feature, mode: o.mode, label: statsLabel(isoWeek), looks }) : undefined;
  return { state: out?.state ?? "done", unclear: [...unclear].filter((id) => table.rows.some((r) => r.studentId === id)) };
}

/** The statistics in a class's file: what people wrote for a week, and the week's table written into Vinh's own tab. */
export const statsTab = { read, write };
