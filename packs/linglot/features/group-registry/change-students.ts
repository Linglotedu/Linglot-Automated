import { foldVi, normalizeVi, vnParts } from "@linglot/core";
import { listPlace, parseDanhSach } from "../../src/roster/danh-sach.js";
import type { SheetCell } from "../../src/sheets/client.js";
import { troubleOf, type SheetTrouble } from "../../src/sheets/errors.js";
import type { StudentRecord } from "../../src/students.js";
import { applyChange, FEATURE_ID, type Ctx } from "./engine.js";

/*
 * Somebody of the management says who left a class and who joined it: the class changes at once, and so does the DANH SÁCH tab of its
 * file, which is read again every day and would otherwise bring the old list back. A leaver's row stays, marked "(nghỉ từ 22/12)", so
 * the attendance beside it is kept; a new name goes on the first free row under the list.
 */

const LIST = "danh sach";
const words = (row: string[] | undefined): boolean => (row ?? []).some((c) => /\p{L}/u.test(c) && !/^(?:true|false)$/iu.test(c.trim()));

type Plan = { cells: SheetCell[]; rowOf: Map<string, number>; /** Not on the tab, or no free row there. */ missing: string[] };

/** The cells of the tab that say it. `join`: the names to put on the list. */
export function planList(rows: string[][], leave: readonly StudentRecord[], join: readonly string[], day: string): Plan {
  const plan: Plan = { cells: [], rowOf: new Map(), missing: [] };
  const at = listPlace(rows);
  if (at === undefined) return { ...plan, missing: [...leave.map((s) => s.name), ...join] };
  const col = at.column + 1;
  const a1 = (row: number, c = col): string => `${letters(c)}${row}`;
  const entries = parseDanhSach(rows);
  for (const s of leave) {
    const e = entries.find((x) => normalizeVi(x.name) === normalizeVi(s.name));
    if (e === undefined) plan.missing.push(s.name);
    else plan.cells.push({ a1: a1(e.row), value: `${e.name} (nghỉ từ ${day})` });
  }
  let last = entries.reduce((n, e) => Math.max(n, e.row), at.header + 1);
  let number = Number((rows[last - 1]?.[at.column - 1] ?? "").trim() || Number.NaN);
  for (const name of join) {
    // Back again: their own row is still there.
    const own = rows.findIndex((r, i) => i > at.header && foldVi(r[at.column] ?? "").startsWith(`${foldVi(name)} (nghi tu`));
    if (own >= 0) {
      plan.cells.push({ a1: a1(own + 1), value: name });
      plan.rowOf.set(name, own + 1);
      continue;
    }
    let row = last + 1;
    while ((rows[row - 1]?.[at.column] ?? "") !== "") row++;
    // The row under the list belongs to something else.
    if (words(rows[row - 1])) {
      plan.missing.push(name);
      continue;
    }
    plan.cells.push({ a1: a1(row), value: name });
    if (at.column > 0 && Number.isInteger(number) && (rows[row - 1]?.[at.column - 1] ?? "") === "") plan.cells.push({ a1: a1(row, col - 1), value: String(++number) });
    plan.rowOf.set(name, row);
    last = row;
  }
  return plan;
}

const letters = (col: number): string => (col > 26 ? letters(Math.floor((col - 1) / 26)) : "") + String.fromCharCode(65 + ((col - 1) % 26));

/** `file`: "changed", why it was not, or undefined for a class without a file. `missing`: who the file does not show rightly yet. */
export type StudentsChanged = { left: string[]; joined: string[]; count: number; file?: "changed" | "not-allowed" | SheetTrouble; missing: string[] };

export async function changeStudents(ctx: Ctx, classId: string, leave: readonly StudentRecord[], join: readonly string[]): Promise<StudentsChanged> {
  const { d, m } = vnParts(ctx.clock.now());
  const before = ctx.pack.students.list(classId, { includeInactive: true });
  let file: StudentsChanged["file"];
  let plan: Plan = { cells: [], rowOf: new Map(), missing: [] };
  try {
    const tab = await ctx.pack.sheets.readTab(classId, LIST);
    if (tab !== undefined) {
      plan = planList(tab.rows, leave, join, `${d}/${m}`);
      const out = plan.cells.length > 0 ? await ctx.pack.sheets.edit(classId, tab.title, plan.cells, FEATURE_ID) : undefined;
      file = out?.state === "not-allowed" ? "not-allowed" : "changed";
    } else if ((ctx.pack.classes.get(classId)?.sheetId ?? "") !== "") file = "no-tab";
  } catch (err) {
    file = troubleOf(err);
    ctx.log.info({ classId, err: err instanceof Error ? err.message : "error" }, "the list in the class's file could not be changed");
  }
  const back = join.flatMap((name) => before.find((s) => !s.active && normalizeVi(s.name) === normalizeVi(name)) ?? []);
  for (const s of back) ctx.pack.students.back(s.id);
  applyChange(ctx, classId, {
    unchanged: 0, moved: [], renamed: [], duplicates: [],
    added: join.filter((name) => !back.some((s) => normalizeVi(s.name) === normalizeVi(name))).map((name) => ({ name, row: plan.rowOf.get(name) ?? 999 })),
    removed: leave.map((s) => ({ id: s.id, name: s.name })),
  });
  return { left: leave.map((s) => s.name), joined: [...join], count: ctx.pack.students.list(classId).length, ...(file !== undefined ? { file } : {}), missing: plan.missing };
}
