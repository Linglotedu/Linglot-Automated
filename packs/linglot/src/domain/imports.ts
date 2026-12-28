import { foldVi, isoWeekVn, vnDate, type Clock, type Db } from "@linglot/core";
import { addDays } from "./calendar.js";
import type { AssignmentKind } from "./events.js";
import { mondayOfIsoWeek } from "./weeks.js";

/** Where results students get on a site come from: K12 (TAK12), or the LINGLOT web page (Shadowing, written summaries). */
export type ImportSource = "k12" | "web";

/** The children a site's list shows without a result, by kind of work. */
export type NoResult = Partial<Record<AssignmentKind, string[]>>;

/** One class's results of a week as somebody sent them. `complete`: every child of the class was on the list. `none`: missing on a list from before that was kept. */
export type ResultImport = { classId: string; isoWeek: string; source: ImportSource; by: string; at: Date; rows: number; unplaced: string[]; late: number; complete: boolean; none?: NoResult };

type Row = { class_id: string; iso_week: string; source: string; by: string; at: string; rows_read: number; unplaced_json: string; late: number; complete: number; none_json: string | null };

/** Pack table `p_linglot_imports`: the latest import of each class, week and source (the marks themselves are in `scores`). */
export class ImportStore {
  constructor(private readonly o: { db: Db; clock: Pick<Clock, "now"> }) {}

  record(i: Omit<ResultImport, "at"> & { at?: Date }): void {
    this.o.db
      .prepare(
        `INSERT INTO p_linglot_imports (class_id, iso_week, source, "by", at, rows_read, unplaced_json, late, complete, none_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (class_id, iso_week, source) DO UPDATE SET "by" = excluded."by", at = excluded.at, rows_read = excluded.rows_read,
           unplaced_json = excluded.unplaced_json, late = excluded.late, complete = max(complete, excluded.complete), none_json = coalesce(excluded.none_json, none_json)`,
      )
      .run(i.classId, i.isoWeek, i.source, i.by, (i.at ?? this.o.clock.now()).toISOString(), i.rows, JSON.stringify(i.unplaced), i.late, i.complete ? 1 : 0, i.none === undefined ? null : JSON.stringify(i.none));
  }

  of(classId: string, isoWeek: string, source: ImportSource): ResultImport | undefined {
    const r = this.o.db.prepare("SELECT * FROM p_linglot_imports WHERE class_id = ? AND iso_week = ? AND source = ?").get(classId, isoWeek, source) as Row | undefined;
    if (!r) return undefined;
    return { classId: r.class_id, isoWeek: r.iso_week, source: r.source as ImportSource, by: r.by, at: new Date(r.at), rows: r.rows_read, unplaced: JSON.parse(r.unplaced_json) as string[], late: r.late, complete: r.complete === 1, ...(r.none_json === null ? {} : { none: JSON.parse(r.none_json) as NoResult }) };
  }

  /** The list of a class that came last from a site, of whatever week. */
  latest(classId: string, source: ImportSource): ResultImport | undefined {
    const r = this.o.db.prepare("SELECT iso_week FROM p_linglot_imports WHERE class_id = ? AND source = ? ORDER BY at DESC LIMIT 1").get(classId, source) as { iso_week: string } | undefined;
    return r && this.of(classId, r.iso_week, source);
  }

  /** A list recorded by mistake: as if it had never come. */
  forget(classId: string, isoWeek: string, source: ImportSource): void {
    this.o.db.prepare("DELETE FROM p_linglot_imports WHERE class_id = ? AND iso_week = ? AND source = ?").run(classId, isoWeek, source);
  }

  /** The week's lists of this site came, and none of this class: whoever opens the site did not find the class there. */
  elsewhere(classId: string, isoWeek: string, source: ImportSource): boolean {
    return this.of(classId, isoWeek, source) === undefined && this.o.db.prepare("SELECT 1 FROM p_linglot_imports WHERE iso_week = ? AND source = ? LIMIT 1").get(isoWeek, source) !== undefined;
  }
}

// --- reading what was sent (pure: no AI, no clock) ----------------------------------------------------------------------------

/** The kinds of mark the LINGLOT web page holds (the two kinds Vinh never marks himself, §8.15). */
export type WebKind = "shadowing" | "summary";

/**
 * One line of a result list as read. A line with `unsure` is never stored: it is named to the sender instead. `noResult`: the
 * name is on the list but the child has no result ("chưa làm", an empty cell), so the child counts as seen. `tasks`: how many of the
 * week's exercises are done, which is what K12's own list of a class shows; it gives no mark and no hand-in time.
 */
export type ImportRow = {
  name: string;
  k12?: { correct: number; assigned: number };
  tasks?: { done: number; given: number };
  web?: Partial<Record<WebKind, number>>;
  handedIn?: { at: Date; dateOnly: boolean };
  noResult?: boolean;
  unsure?: string;
};

type ReadTable = { source?: ImportSource; rows: ImportRow[]; /** True when a column or a field with hand-in times was on the page. */ hasTimes: boolean };

const numberOf = (s: string): number => Number(s.replace(",", "."));

/** The hand-in time of a cell: "25/12/2026 19:42", "25/12 19:42", "19:42 25-12-2026", "2026-12-25 19:42", or a date alone. Undefined when it is none of these. */
export function parseHandIn(cell: string, nearIsoWeek: string): { at: Date; dateOnly: boolean } | undefined {
  const s = cell.normalize("NFC").trim();
  const time = /(?<!\d)([01]?\d|2[0-3])\s*[:h]\s*([0-5]\d)(?:\s*:\s*[0-5]\d)?(?!\d)/u.exec(s);
  let d: number, m: number, y: number | undefined;
  const iso = /(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/u.exec(s);
  const vn = /(?<![\d:])(\d{1,2})\s*[/.-]\s*(\d{1,2})(?:\s*[/.-]\s*(\d{4}|\d{2}))?(?![\d:])/u.exec(s);
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])] as [number, number, number];
  else if (vn) {
    [d, m] = [Number(vn[1]), Number(vn[2])] as [number, number];
    if (vn[3] !== undefined) y = vn[3].length === 2 ? 2000 + Number(vn[3]) : Number(vn[3]);
  } else return undefined;
  if (m < 1 || m > 12 || d < 1 || d > 31) return undefined;
  if (y === undefined) {
    // No year: the year in which that day falls closest to the week asked for.
    const monday = mondayOfIsoWeek(nearIsoWeek);
    const base = Number(monday.slice(0, 4));
    const near = vnDate(base, Number(monday.slice(5, 7)), Number(monday.slice(8, 10))).getTime();
    y = [base - 1, base, base + 1].sort((a, b) => Math.abs(vnDate(a, m, d).getTime() - near) - Math.abs(vnDate(b, m, d).getTime() - near))[0] ?? base;
  }
  const hh = time ? Number(time[1]) : 12;
  const mi = time ? Number(time[2]) : 0;
  const at = vnDate(y, m, d, hh, mi);
  // A day that does not exist (31/2) rolls over into the next month: refuse it.
  if (new Date(at.getTime() + 7 * 3_600_000).getUTCDate() !== d) return undefined;
  return { at, dateOnly: time === null };
}

/**
 * The ISO week a page says it is about: in its title ("Tuần 15 (14/12-20/12)") or by the days chosen on the site ("20 thg 12 - 27 thg 12",
 * Sunday to Sunday). It is the week the middle of those days is in. Undefined when it does not print two days about a week apart.
 */
export function weekPrinted(text: string, nearIsoWeek: string): string | undefined {
  const t = foldVi(text)
    .replace(/\s*\b(?:thg|thang)\b\.?\s*/gu, "/")
    .replace(/,?\s*\bnam\b\s*/gu, "/")
    // "20-27/12": the month stands once, for both.
    .replace(/(?<![\p{L}\d/.-])(\d{1,2})\s*(?:[-–—]|den)\s*(\d{1,2})\s*\/\s*(\d{1,2})(?!\d)/gu, "$1/$3 – $2/$3");
  // Not the figures of a class code ("B1.9").
  const days = [...t.matchAll(/(?<![\p{L}\d/.])\d{1,2}\s*([/.-])\s*\d{1,2}(?:\s*\1\s*(?:\d{4}|\d{2}))?(?!\d)/gu)].map((m) => parseHandIn(m[0].replace(/\s+/gu, ""), nearIsoWeek)?.at.getTime());
  const [from, to] = days;
  if (days.length !== 2 || from === undefined || to === undefined) return undefined;
  const apart = Math.round((to - from) / 86_400_000);
  return apart >= 4 && apart <= 9 ? isoWeekVn(new Date((from + to) / 2)) : undefined;
}

/** The instant a week's results stop counting: its Sunday at `closesAt` ("20:00"), Vietnam time. */
export function weekCutoff(isoWeek: string, closesAt: string): Date {
  const [y, mo, d] = addDays(mondayOfIsoWeek(isoWeek), 6).split("-").map(Number) as [number, number, number];
  const [h, mi] = closesAt.split(":").map(Number) as [number, number];
  return vnDate(y, mo, d, h, mi);
}

/** What a hand-in time means for a week: counted, too late to count, or too vague to tell (a date alone on the Sunday itself). */
export function timeVerdict(t: { at: Date; dateOnly: boolean }, isoWeek: string, closesAt: string): "ok" | "late" | "vague" {
  const cutoff = weekCutoff(isoWeek, closesAt);
  if (t.dateOnly) {
    const day = vnDate(...(addDays(mondayOfIsoWeek(isoWeek), 6).split("-").map(Number) as [number, number, number]));
    if (t.at.getTime() >= day.getTime() + 86_400_000) return "late";
    return t.at.getTime() >= day.getTime() ? "vague" : "ok";
  }
  return t.at.getTime() > cutoff.getTime() ? "late" : "ok";
}

/** A TAK12 exercise has 20 questions (BS-1 §10): fewer than this are exercises, not questions ("2/3"). */
export const K12_QUESTIONS_MIN = 10;

/** Exercises done of those given. None done is no result. */
export const readTasks = (done: number, given: number): { tasks: { done: number; given: number } } | { noResult: true } | { unsure: string } =>
  given < 1 ? { unsure: "không rõ số bài được giao" } : done < 1 ? { noResult: true } : { tasks: { done: Math.min(done, given), given } };

/** The score cell of a K12 line: "18/20" (a result), "2/3" (exercises done), blank or "chưa làm" (no result), anything else unsure. */
export function readK12Cell(cell: string): { k12: { correct: number; assigned: number } } | ReturnType<typeof readTasks> {
  const s = foldVi(cell).trim();
  if (s === "" || s === "-" || /^(chua|khong)\s+(lam|nop)|^(not|no)\b/u.test(s)) return { noResult: true };
  const m = /^(\d{1,4})\s*\/\s*(\d{1,4})(?:\s*(?:cau|c))?$/u.exec(s);
  if (!m) return { unsure: "không rõ kết quả" };
  const correct = Number(m[1]);
  const assigned = Number(m[2]);
  if (assigned < 1 || correct > assigned * 2) return { unsure: "kết quả không hợp lý" };
  return assigned < K12_QUESTIONS_MIN ? readTasks(correct, assigned) : { k12: { correct, assigned } };
}

/** A web mark: a number from 0 to 100 ("85", "9,5"); blank or "chưa làm" is no result; anything else unsure. */
export function readWebCell(cell: string): { value: number } | { noResult: true } | { unsure: string } {
  const s = foldVi(cell).trim();
  if (s === "" || s === "-" || /^(chua|khong)\s+(lam|nop)/u.test(s)) return { noResult: true };
  if (!/^\d{1,3}(?:[.,]\d{1,2})?$/u.test(s)) return { unsure: "không rõ điểm" };
  const v = numberOf(s);
  return v > 100 ? { unsure: "điểm không hợp lý" } : { value: v };
}

/** Splits a pasted table or a CSV into cells. Tab, "|", ";" or "," (the one most lines agree on); a line with one cell stays one cell. */
export function splitTable(text: string): string[][] {
  const lines = text.normalize("NFC").split(/\r?\n/u).map((l) => l.replace(/\u0000/gu, "").trim()).filter((l) => l !== "");
  const cut = (line: string, sep: string): string[] => {
    if (sep === "\t" || sep === "|") return line.split(sep).map((c) => c.trim());
    const out: string[] = [];
    let cur = "";
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i] as string;
      if (ch === '"') {
        if (quoted && line[i + 1] === '"') { cur += '"'; i++; } else quoted = !quoted;
      } else if (ch === sep && !quoted) { out.push(cur.trim()); cur = ""; } else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };
  let best: { sep: string; hits: number } = { sep: "\t", hits: 0 };
  for (const sep of ["\t", "|", ";", ","]) {
    const hits = lines.filter((l) => cut(l, sep).length >= 2).length;
    if (hits > best.hits) best = { sep, hits };
  }
  if (best.hits < Math.max(1, Math.ceil(lines.length / 2))) {
    // No separator: "Nguyễn An 18/20" or "Nguyễn An 85", the result at the end of the line.
    return lines.map((l) => {
      const m = /^(.*?\p{L})\s+(\d{1,4}\s*\/\s*\d{1,4}|\d{1,3}(?:[.,]\d{1,2})?)$/u.exec(l);
      return m ? [m[1] as string, m[2] as string] : [l];
    });
  }
  return lines.map((l) => (best.sep === "|" ? cut(l, "|").filter((c, i, a) => !(c === "" && (i === 0 || i === a.length - 1))) : cut(l, best.sep)));
}

const HEADER_WORDS = /ho ten|ho va ten|\bten\b|hoc vien|hoc sinh|name|student|ket qua|diem|score|result|shadowing|tom tat|summary|nop|submit/u;

type Roles = { name: number; time: number; k12: number; generic: number; shadowing: number; summary: number; given: number; done: number };
const NO_ROLES: Roles = { name: -1, time: -1, k12: -1, generic: -1, shadowing: -1, summary: -1, given: -1, done: -1 };

function rolesOf(header: string[]): Roles {
  const r: Roles = { ...NO_ROLES };
  header.forEach((raw, i) => {
    const h = foldVi(raw);
    if (h === "") return;
    if (/shadowing/u.test(h)) r.shadowing = r.shadowing < 0 ? i : r.shadowing;
    else if (/tom tat|summary|writing|viet lai/u.test(h)) r.summary = r.summary < 0 ? i : r.summary;
    else if (/nop|submitted|thoi gian|time|\bngay\b|date|hand/u.test(h)) r.time = r.time < 0 ? i : r.time;
    else if (/duoc giao/u.test(h)) r.given = r.given < 0 ? i : r.given;
    else if (/da hoan thanh/u.test(h)) r.done = r.done < 0 ? i : r.done;
    else if (/k12|tak12|so cau|\bdung\b|correct/u.test(h)) r.k12 = r.k12 < 0 ? i : r.k12;
    else if (/ket qua|diem|score|result/u.test(h)) r.generic = r.generic < 0 ? i : r.generic;
    else if (/ho ten|ho va ten|\bten\b|hoc vien|hoc sinh|name|student/u.test(h)) r.name = r.name < 0 ? i : r.name;
  });
  return r;
}

const SKIP_NAMES = new Set(["tong", "trung binh", "average", "total", "stt", "no", "#", "cong"]);

/**
 * Reads a table of results. `hint` is the source the sender or the page says it is; without one the table decides ("18/20" is
 * K12, Shadowing and summary columns are the web). A line the table does not make clear is `unsure`: it is never guessed.
 */
export function readTable(table: string[][], isoWeek: string, hint?: ImportSource): ReadTable {
  const first = table.findIndex((r) => r.filter((c) => HEADER_WORDS.test(foldVi(c))).length >= 2 || (r.length >= 2 && r.some((c) => /^(ho ten|ho va ten|ten|name|hoc vien)/u.test(foldVi(c)))));
  const roles = first >= 0 ? rolesOf(table[first] as string[]) : NO_ROLES;
  // The list K12 shows and exports of a class: "Số b/tập được giao", "Đã hoàn thành".
  const counts = roles.given >= 0 && roles.done >= 0;
  const body = table.slice(first >= 0 ? first + 1 : 0);
  const source: ImportSource | undefined = hint ?? (roles.shadowing >= 0 || roles.summary >= 0 ? "web" : roles.k12 >= 0 || counts ? "k12" : body.some((r) => r.some((c) => /^\d{1,4}\s*\/\s*\d{1,4}$/u.test(c.trim()))) ? "k12" : undefined);
  const rows: ImportRow[] = [];
  let hasTimes = roles.time >= 0;
  for (const cells of body) {
    let nameAt = roles.name;
    if (nameAt < 0) nameAt = cells.findIndex((c) => /\p{L}{2}/u.test(c) && !/^\d/u.test(c.trim()) && !HEADER_WORDS.test(foldVi(c)) && parseHandIn(c, isoWeek) === undefined);
    const name = nameAt >= 0 ? (cells[nameAt] ?? "").replace(/\s+/gu, " ").trim() : "";
    if (name === "" || !/\p{L}/u.test(name) || SKIP_NAMES.has(foldVi(name))) continue;
    const row: ImportRow = { name };
    const cell = (i: number): string => (i >= 0 ? (cells[i] ?? "") : "");
    // Without a header the result and the time are found by their look.
    const rest = cells.filter((_, i) => i !== nameAt);
    let timeCell = cell(roles.time);
    if (roles.time < 0) {
      const t = rest.find((c) => /\d\s*[:h]\s*\d{2}/u.test(c) || /\d{1,2}\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{2,4}/u.test(c));
      if (t !== undefined) { timeCell = t; hasTimes = true; }
    }
    const mark = (cellText: string, kind: "k12" | WebKind | "web"): void => {
      if (kind === "k12") {
        const r = readK12Cell(cellText);
        if ("k12" in r) row.k12 = r.k12; else if ("tasks" in r) row.tasks = r.tasks; else if ("unsure" in r) row.unsure = r.unsure; else row.noResult = true;
      } else if (kind === "web") {
        row.unsure = "không rõ là điểm Shadowing hay bài tóm tắt";
      } else {
        const r = readWebCell(cellText);
        if ("value" in r) row.web = { ...row.web, [kind]: r.value }; else if ("unsure" in r) row.unsure = r.unsure; else row.noResult ??= true;
      }
    };
    if (source === "web") {
      if (roles.shadowing >= 0) mark(cell(roles.shadowing), "shadowing");
      if (roles.summary >= 0 && row.unsure === undefined) mark(cell(roles.summary), "summary");
      if (roles.shadowing < 0 && roles.summary < 0) {
        const g = roles.generic >= 0 ? cell(roles.generic) : (rest.find((c) => /^\d{1,3}(?:[.,]\d{1,2})?$/u.test(c.trim())) ?? "");
        if (g.trim() === "") row.noResult = true; else mark(g, "web");
      }
      if (row.web !== undefined) delete row.noResult;
    } else if (source === "k12" || source === undefined) {
      const c = roles.k12 >= 0 ? cell(roles.k12) : roles.generic >= 0 ? cell(roles.generic) : (rest.find((x) => /^\d{1,4}\s*\/\s*\d{1,4}/u.test(x.trim())) ?? rest.find((x) => /^\d{1,3}(?:[.,]\d)?$/u.test(x.trim())) ?? "");
      if (counts) {
        const [done, given] = [cell(roles.done), cell(roles.given)].map((x) => (/^\d{1,3}$/u.test(x.trim()) ? Number(x) : NaN)) as [number, number];
        Object.assign(row, Number.isNaN(done + given) ? { unsure: "không rõ số bài" } : readTasks(done, given));
      } else if (source === undefined && c.trim() !== "" && !/\//u.test(c)) row.unsure = "không rõ đây là bảng K12 hay web";
      else mark(c, "k12");
    }
    if (row.unsure === undefined && (row.k12 !== undefined || row.web !== undefined)) {
      if (timeCell.trim() !== "") {
        const t = parseHandIn(timeCell, isoWeek);
        if (t) row.handedIn = t; else row.unsure = "không rõ giờ nộp";
      } else if (hasTimes) row.unsure = "thiếu giờ nộp";
    }
    if (row.unsure !== undefined && row.k12 === undefined && row.web === undefined) delete row.noResult;
    rows.push(row);
  }
  return { ...(source !== undefined ? { source } : {}), rows, hasTimes };
}
