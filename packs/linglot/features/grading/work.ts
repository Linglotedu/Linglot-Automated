import { isoWeekVn, type Bi, type IncomingEvent } from "@linglot/core";
import type { Grading } from "../../src/domain/gradings.js";
import { normalizeLabel, type Graded } from "../../src/domain/scoring.js";
import type { Submission } from "../../src/domain/submissions.js";
import type { Assignment } from "../../src/domain/weeks.js";
import { namesWorkbook, workbookSetIn, type SetPage } from "../../src/grading/work-set.js";
import { spanOf } from "../../src/stats.js";
import type { Ctx } from "./engine.js";

/** What a piece of work is: its assignment, the pages and exercises that were set, the week and kind it counts for, its mark. */

const DAY = 86_400_000;
/** Homework is set for about a week. */
const SET_DAYS = 8;

export function assignmentOf(ctx: Ctx, sub: Pick<Submission, "assignmentId" | "forWeek" | "isoWeek" | "classId">): Assignment | undefined {
  if (sub.assignmentId === undefined) return undefined;
  const weeks = [...new Set([sub.forWeek, sub.isoWeek])];
  return weeks.flatMap((w) => ctx.pack.weeks.assignments(sub.classId, w)).find((a) => a.id === sub.assignmentId);
}

/** The pages and exercises set; `sure` when they were set for this very work (its line in the plan, or its lesson's report). */
export type WorkSet = { pages: SetPage[]; sure: boolean };

/**
 * What was set for the work: what the plan's line names, else the homework line of its lesson's report. When neither names a page,
 * what the teachers set in the main group in the week before (the latest words about a page count): a guide to the exercises, not a
 * limit on the pages, since the work may be older.
 */
export function setFor(ctx: Ctx, sub: Pick<Submission, "classId" | "receivedAt">, assignment: Assignment | undefined): WorkSet {
  const named = assignment ? workbookSetIn(assignment.title) : [];
  if (named.length > 0 || (assignment !== undefined && assignment.kind !== "workbook")) return { pages: named, sure: true };
  const homework = assignment?.sessionId === undefined ? undefined : ctx.pack.calendar.reportOf(assignment.sessionId)?.fields.homework;
  const reported = typeof homework === "string" && namesWorkbook(homework) ? workbookSetIn(homework) : [];
  if (reported.length > 0) return { pages: reported, sure: true };
  const rows = ctx.db
    .prepare("SELECT page, exercises_json FROM f_grading_set WHERE class_id = ? AND at >= ? AND at <= ? ORDER BY page")
    .all(sub.classId, new Date(sub.receivedAt.getTime() - SET_DAYS * DAY).toISOString(), sub.receivedAt.toISOString()) as { page: number; exercises_json: string | null }[];
  return { pages: rows.map((r) => ({ page: r.page, ...(r.exercises_json !== null ? { exercises: JSON.parse(r.exercises_json) as string[] } : {}) })), sure: false };
}

/** A teacher names Workbook pages in the class's main group (a lesson report too): kept as a guide to what was set. */
export function noteSet(ctx: Ctx, e: IncomingEvent): void {
  if (e.text === undefined || !namesWorkbook(e.text)) return;
  const g = ctx.directory.group(e.threadId);
  if (g?.kind !== "main" || !g.active || g.classId === undefined || !ctx.pack.people.isStaffOf(e.senderId, g.classId)) return;
  const put = ctx.db.prepare("INSERT INTO f_grading_set (class_id, page, exercises_json, at) VALUES (?, ?, ?, ?) ON CONFLICT (class_id, page) DO UPDATE SET exercises_json = excluded.exercises_json, at = excluded.at");
  for (const p of workbookSetIn(e.text)) put.run(g.classId, p.page, p.exercises ? JSON.stringify(p.exercises) : null, e.at.toISOString());
}

const KIND: Record<"workbook" | "supplementary", Bi> = {
  workbook: { vi: "Workbook", en: "Workbook" },
  supplementary: { vi: "bổ trợ", en: "supplementary" },
};
export const kindName = (k: "workbook" | "supplementary"): Bi => KIND[k];

/** The kind of homework a grading is (workbook unless its assignment is supplementary work), its assignment and the week it was for. */
export function workOf(ctx: Ctx, g: Grading): { kind: "workbook" | "supplementary"; assignmentId?: string; week: string } {
  const sub = ctx.pack.submissions.get(g.submissionId);
  const assignment = sub ? assignmentOf(ctx, sub) : undefined;
  return { kind: assignment?.kind === "supplementary" ? "supplementary" : "workbook", ...(assignment ? { assignmentId: assignment.id } : {}), week: sub?.forWeek ?? g.isoWeek };
}

/** "tuần này" / "this week" for the current week, else "tuần 21/12–27/12" / "for 21/12–27/12". */
export function weekWords(ctx: Ctx, isoWeek: string): Bi {
  if (isoWeek === isoWeekVn(ctx.clock.now())) return { vi: "tuần này", en: "this week" };
  const { from, to } = spanOf(isoWeek);
  const span = `${from}–${to}`;
  return { vi: `tuần ${span}`, en: `for ${span}` };
}

/** The mark as the week's score of that kind (source bot); a person's score of the same work stays. `returnedAt`: passed on to the student. */
export function recordScore(ctx: Ctx, g: Grading): void {
  if (g.score === undefined) return;
  const w = workOf(ctx, g);
  ctx.pack.scores.record({
    classId: g.classId,
    isoWeek: w.week,
    studentId: g.studentId,
    kind: w.kind,
    ...(w.assignmentId !== undefined ? { assignmentId: w.assignmentId } : {}),
    value: g.score,
    source: "bot",
    ...(g.returnedAt !== undefined ? { returnedAt: g.returnedAt } : {}),
  });
}

export const nameOf = (ctx: Ctx, studentId: string): string => ctx.pack.students.get(studentId)?.name ?? studentId;
export type Located = { pageIndex: number; itemIndex: number; page?: number; item: Graded };

/** The items of a grading that a person names ("câu 3", "bài 2 câu 3", "Listening câu 3", "bài 2"): an exercise by its label, else by a word of it. A page he could not tell may be the `page` they name. */
export function itemsAt(g: Pick<Grading, "pages">, exercise: string | undefined, item: string | undefined, page?: number): Located[] {
  const all = g.pages.flatMap((p, pageIndex) =>
    page !== undefined && p.page !== undefined && p.page !== page ? [] : p.items.flatMap((x, itemIndex): Located[] => (item === undefined || normalizeLabel(x.item) === normalizeLabel(item) ? [{ pageIndex, itemIndex, ...(p.page !== undefined ? { page: p.page } : {}), item: x }] : [])),
  );
  if (exercise === undefined) return all;
  const said = normalizeLabel(exercise);
  const same = all.filter((l) => normalizeLabel(l.item.exercise) === said);
  return same.length > 0 ? same : all.filter((l) => ` ${normalizeLabel(l.item.exercise)} `.includes(` ${said} `));
}

/** An exercise as a message names it: a key keeps its labels in small letters ("vocabulary 1"). */
export const exerciseName = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
/** "bài 2 câu 9" / "exercise 2 item 9". */
export const labelOf = (x: { exercise: string; item: string }): Bi =>
  x.exercise === "" ? { vi: `câu ${x.item}`, en: `item ${x.item}` } : { vi: `bài ${exerciseName(x.exercise)} câu ${x.item}`, en: `exercise ${exerciseName(x.exercise)} item ${x.item}` };

/** "bài 1 câu 2, 5; bài 3 câu 1", at most `max` items, then how many more. */
export function itemsLine(items: readonly { exercise: string; item: string }[], max = 8): Bi {
  const by = new Map<string, string[]>();
  for (const i of items.slice(0, max)) by.set(i.exercise, [...(by.get(i.exercise) ?? []), i.item]);
  const more = items.length - max;
  const join = (lang: "vi" | "en"): string => [...by].map(([exercise, list]) => labelOf({ exercise, item: list.join(", ") })[lang]).join("; ");
  return { vi: `${join("vi")}${more > 0 ? ` và ${more} câu nữa` : ""}`, en: `${join("en")}${more > 0 ? ` and ${more} more` : ""}` };
}

/** One sheet of a piece of work: its page in the book, or which photo it is while the page is not known. */
type Sheet<T> = { page?: number | undefined; photo?: number; items: readonly T[] };

/** "trang 58 bài 2 câu 3, 5; trang 59 bài 1 câu 2": with the page when the work has more than one. */
export function placesLine(sheets: readonly Sheet<{ exercise: string; item: string }>[]): Bi {
  const by = new Map<string, { exercise: string; item: string }[]>();
  const at = (s: Sheet<unknown>): string => (s.page !== undefined ? `trang ${s.page} ` : s.photo !== undefined ? `ảnh ${s.photo} ` : "");
  for (const s of sheets) by.set(at(s), [...(by.get(at(s)) ?? []), ...s.items]);
  const some = [...by].filter(([, items]) => items.length > 0).map(([where, items]) => ({ where: by.size > 1 ? where : "", line: itemsLine(items) }));
  return { vi: some.map((x) => `${x.where}${x.line.vi}`).join("; "), en: some.map((x) => `${x.where.replace("trang", "page").replace("ảnh", "photo")}${x.line.en}`).join("; ") };
}

/** The answers he decided without being sure, for the teachers and nobody else (BS-7), with what they count as; empty without one. */
export function doubtsLine(sheets: readonly Sheet<Graded>[]): Bi {
  const as = (verdict: "right" | "wrong", said: Bi): Bi[] => {
    const at = placesLine(sheets.map((s) => ({ ...s, items: s.items.filter((i) => i.doubt === true && i.verdict === verdict) })));
    return at.vi === "" ? [] : [{ vi: `${at.vi} (tạm tính ${said.vi})`, en: `${at.en} (counted ${said.en} for now)` }];
  };
  const all = [...as("right", { vi: "đúng", en: "right" }), ...as("wrong", { vi: "sai", en: "wrong" })];
  return { vi: all.map((x) => x.vi).join("; "), en: all.map((x) => x.en).join("; ") };
}
