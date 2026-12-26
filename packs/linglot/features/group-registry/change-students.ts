import { foldVi, normalizeVi, vnParts } from "@linglot/core";
import { cutShort } from "../../src/matching.js";
import { isLeft, isLeftTitle, LEFT_TITLE, listPlace, parseDanhSach, type RosterEntry } from "../../src/roster/danh-sach.js";
import { a1Of, parseA1, type SheetStep } from "../../src/sheets/client.js";
import { troubleOf, type SheetTrouble } from "../../src/sheets/errors.js";
import type { StudentRecord } from "../../src/students.js";
import { applyChange, FEATURE_ID, type Ctx } from "./engine.js";

/*
 * Somebody of the management says who left a class and who joined it: the class changes at once, and so does the DANH SÁCH tab of its
 * file, which is read again every day and would otherwise bring the old list back. A leaver's whole row, attendance and all, goes below
 * the list, a few empty rows down under "HỌC SINH ĐÃ NGHỈ", marked "(nghỉ từ 22/12)"; a new name goes on the first free row under the
 * list; the list is numbered again. Somebody marked as gone who still stands among the others goes down with them.
 */

const LIST = "danh sach";
/** Empty rows between the list and those who left. */
const GAP = 3;
/** Something a person put there: a tick box alone is not. */
const used = (row: string[] | undefined): boolean => (row ?? []).some((c) => c.trim() !== "" && !/^(?:true|false)$/iu.test(c.trim()));

type Plan = { steps: SheetStep[]; rowOf: Map<string, number>; /** Not on the tab. */ missing: string[] };

/** The steps that make the tab say it. `here`: the class as it is; other words in the column ("Tổng") are no students. `join`: the names to put on the list. */
export function planList(tab: string[][], formulas: ReadonlySet<string>, here: readonly StudentRecord[], leave: readonly StudentRecord[], join: readonly string[], day: string): Plan {
  const plan: Plan = { steps: [], rowOf: new Map(), missing: [] };
  const at = listPlace(tab);
  if (at === undefined) return { ...plan, missing: [...leave.map((s) => s.name), ...join] };
  // The tab as it is after each step, so that the next one finds its rows.
  const rows = tab.map((r) => [...r]);
  const col = at.column;
  const ours = new Set([...here.map((s) => s.name), ...leave.map((s) => s.name), ...join].map(normalizeVi));
  /** Which of ours stands there: "Ng Thu Trang" is our "Nguyễn Thu Trang". */
  const whose = (cell: string): string | undefined => {
    if (ours.has(normalizeVi(cell))) return normalizeVi(cell);
    const cut = [...ours].filter((o) => cutShort(cell, o));
    return cut.length === 1 ? cut[0] : undefined;
  };
  const list = (): (RosterEntry & { who: string })[] =>
    parseDanhSach(rows).flatMap((e) => {
      const who = whose(e.name);
      return who === undefined ? [] : [{ ...e, who }];
    });
  const name = (row: number): string => rows[row - 1]?.[col] ?? "";
  const move = (row: number, to: number): void => {
    while (rows.length < Math.max(row, to)) rows.push([]);
    rows.splice(to - 1, 0, rows.splice(row - 1, 1)[0] as string[]);
    if (row !== to) plan.steps.push({ op: "move", row, to });
  };
  const insert = (row: number, count: number, like = false): void => {
    while (rows.length < row - 1) rows.push([]);
    rows.splice(row - 1, 0, ...Array.from({ length: count }, (): string[] => []));
    plan.steps.push({ op: "insert", row, count, like });
  };
  const set = (row: number, column: number, value: string | number): void => {
    while (rows.length < row) rows.push([]);
    const r = rows[row - 1] as string[];
    while (r.length <= column) r.push("");
    r[column] = String(value);
    plan.steps.push({ op: "set", a1: a1Of(row, column + 1), value });
  };
  const numbers = col - 1;
  const numbered = numbers >= 0 && list().some((e) => /^\d+$/u.test(rows[e.row - 1]?.[numbers] ?? "")) && ![...formulas].some((a1) => parseA1(a1).col === col);
  const title = (): number => rows.findIndex((r, i) => i > at.header && isLeftTitle(r[col] ?? "")) + 1;
  const end = (): number => list().reduce((n, e) => Math.max(n, e.row), at.header + 1);

  const goneRow = (who: string): number =>
    rows.findIndex((r, i) => {
      const [gone = "", since = ""] = normalizeVi(r[col] ?? "").split(" (");
      return i > at.header && foldVi(since).startsWith("nghi tu") && (foldVi(gone) === foldVi(who) || cutShort(gone, who));
    }) + 1;
  /** The row goes below the list, under `said`. */
  const down = (from: number, said: string): void => {
    if (title() === 0) {
      let last = rows.length;
      while (last > from && !used(rows[last - 1])) last--;
      // One empty row more than needed, so the last leaver never stands on the very edge of the tab.
      insert(last + 1, GAP + 2);
      set(last + GAP + 1, col, LEFT_TITLE);
    }
    let to = title();
    while (name(to + 1) !== "") to++;
    // Taken out from above, everything below comes up by one: the row after the last leaver is then `to`.
    move(from, to);
    if (name(to) !== said) set(to, col, said);
    if (numbered) set(to, numbers, "");
  };
  /** The first one marked as gone who still stands in the list. */
  const among = (): number => {
    for (let row = at.header + 2, empty = 0; row <= rows.length && empty < 2 && !isLeftTitle(name(row)); row++) {
      empty = name(row).trim() === "" ? empty + 1 : 0;
      if (isLeft(name(row))) return row;
    }
    return 0;
  };

  for (const s of leave) {
    const e = list().find((x) => x.who === normalizeVi(s.name));
    if (e !== undefined) down(e.row, `${e.name} (nghỉ từ ${day})`);
    else if (goneRow(s.name) === 0) plan.missing.push(s.name);
  }
  for (let row = among(); row > 0; row = among()) down(row, name(row));
  // One or two standing under the line that closes the list ("Tổng", "Vắng"): back up, under the last student.
  const closing = parseDanhSach(rows).filter((e) => whose(e.name) === undefined).at(-1)?.row ?? 0;
  const under = closing === 0 ? [] : list().filter((e) => e.row > closing);
  if (under.length > 0 && under.length <= 2 && list().length > 2 * under.length) {
    under.forEach((e, i) => {
      const at = closing + i;
      if ((rows[e.row - 1] ?? []).some((c, k) => k !== col && k !== numbers && used([c]))) return move(e.row, at);
      insert(at, 1, true);
      set(at, col, e.name);
      // Their old row came down by one.
      set(e.row + 1, col, "");
      if (numbers >= 0) set(e.row + 1, numbers, "");
      for (const later of under.slice(i + 1)) later.row++;
    });
  }
  for (const who of join) {
    let row = end() + 1;
    // Back again: their own row is still there.
    const own = goneRow(who);
    if (own > 0) {
      if (own < row) row = own;
      else move(own, row);
    } else if (used(rows[row - 1]) || (title() > 0 && row >= title() - GAP)) insert(row, 1, true);
    set(row, col, who);
  }
  for (const e of list()) plan.rowOf.set(e.who, e.row);
  if (numbered) list().forEach((e, i) => (rows[e.row - 1]?.[numbers] ?? "") !== String(i + 1) && set(e.row, numbers, i + 1));
  return plan;
}

/** `file`: "changed", why it was not, or undefined for a class without a file. `missing`: who the file does not show rightly yet. */
export type StudentsChanged = { left: string[]; joined: string[]; count: number; file?: "changed" | "not-allowed" | SheetTrouble; missing: string[] };

export async function changeStudents(ctx: Ctx, classId: string, leave: readonly StudentRecord[], join: readonly string[]): Promise<StudentsChanged> {
  const { d, m } = vnParts(ctx.clock.now());
  const before = ctx.pack.students.list(classId, { includeInactive: true });
  let file: StudentsChanged["file"];
  let plan: Plan = { steps: [], rowOf: new Map(), missing: [] };
  try {
    if ((ctx.pack.classes.get(classId)?.sheetId ?? "") !== "") {
      const out = await ctx.pack.sheets.arrange(classId, LIST, (rows, formulas) => (plan = planList(rows, formulas, before.filter((s) => s.active), leave, join, `${d}/${m}`)).steps, FEATURE_ID);
      file = out === "done" ? "changed" : out;
    }
  } catch (err) {
    file = troubleOf(err);
    ctx.log.info({ classId, err: err instanceof Error ? err.message : "error" }, "the list in the class's file could not be changed");
  }
  const back = join.flatMap((name) => before.find((s) => !s.active && normalizeVi(s.name) === normalizeVi(name)) ?? []);
  for (const s of back) ctx.pack.students.back(s.id);
  applyChange(ctx, classId, {
    unchanged: 0,
    // The others stand in other rows now.
    moved: before.flatMap((s) => (s.active && !leave.some((x) => x.id === s.id) && plan.rowOf.has(normalizeVi(s.name)) ? [{ id: s.id, row: plan.rowOf.get(normalizeVi(s.name)) as number }] : [])),
    renamed: [], duplicates: [],
    added: join.filter((name) => !back.some((s) => normalizeVi(s.name) === normalizeVi(name))).map((name) => ({ name, row: plan.rowOf.get(normalizeVi(name)) ?? 999 })),
    removed: leave.filter((s) => s.active).map((s) => ({ id: s.id, name: s.name })),
  });
  return { left: leave.map((s) => s.name), joined: [...join], count: ctx.pack.students.list(classId).length, ...(file !== undefined ? { file } : {}), missing: plan.missing };
}
