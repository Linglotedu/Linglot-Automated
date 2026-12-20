import { isoWeekVn, type Bi } from "@linglot/core";
import { addDays } from "../../src/domain/calendar.js";
import type { Grading } from "../../src/domain/gradings.js";
import type { Submission } from "../../src/domain/submissions.js";
import { mondayOfIsoWeek, type Assignment } from "../../src/domain/weeks.js";
import { namesWorkbook, workbookSetIn, type SetPage } from "../../src/grading/work-set.js";
import type { Ctx } from "./engine.js";

/** What a piece of work is: its assignment, the pages and exercises that were set, the week and kind it counts for, its mark. */

const DAY = 86_400_000;
/** A lesson report sets homework for about a week. */
const REPORT_DAYS = 8;

export function assignmentOf(ctx: Ctx, sub: Pick<Submission, "assignmentId" | "forWeek" | "isoWeek" | "classId">): Assignment | undefined {
  if (sub.assignmentId === undefined) return undefined;
  const weeks = [...new Set([sub.forWeek, sub.isoWeek])];
  return weeks.flatMap((w) => ctx.pack.weeks.assignments(sub.classId, w)).find((a) => a.id === sub.assignmentId);
}

/**
 * The pages and exercises set for the work: what the plan's line names; else what the homework line of the lesson's report
 * names, or that of the latest report before the work came. Empty when nobody named a page.
 */
export function setFor(ctx: Ctx, sub: Pick<Submission, "classId" | "receivedAt">, assignment: Assignment | undefined): SetPage[] {
  const named = assignment ? workbookSetIn(assignment.title) : [];
  if (named.length > 0 || (assignment !== undefined && assignment.kind !== "workbook")) return named;
  const homework = (sessionId: string): SetPage[] => {
    const text = ctx.pack.calendar.reportOf(sessionId)?.fields.homework;
    return typeof text === "string" && namesWorkbook(text) ? workbookSetIn(text) : [];
  };
  if (assignment?.sessionId !== undefined) return homework(assignment.sessionId);
  const sessions = ctx.pack.calendar.list(sub.classId, new Date(sub.receivedAt.getTime() - REPORT_DAYS * DAY), sub.receivedAt);
  for (const s of [...sessions].sort((a, b) => b.startAt.getTime() - a.startAt.getTime())) {
    const set = homework(s.id);
    if (set.length > 0) return set;
  }
  return [];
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

const ddmm = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

/** "tuần này" / "this week" for the current week, else "tuần 21/12–27/12" / "for 21/12–27/12". */
export function weekWords(ctx: Ctx, isoWeek: string): Bi {
  if (isoWeek === isoWeekVn(ctx.clock.now())) return { vi: "tuần này", en: "this week" };
  const m = mondayOfIsoWeek(isoWeek);
  const span = `${ddmm(m)}–${ddmm(addDays(m, 6))}`;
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
export const givenName = (full: string): string => full.trim().split(/\s+/u).at(-1) ?? full;

/** "bài 2 câu 9" / "exercise 2 item 9". */
export const labelOf = (x: { exercise: string; item: string }): Bi =>
  x.exercise === "" ? { vi: `câu ${x.item}`, en: `item ${x.item}` } : { vi: `bài ${x.exercise} câu ${x.item}`, en: `exercise ${x.exercise} item ${x.item}` };

/** "bài 1 câu 2, 5; bài 3 câu 1", at most `max` items, then how many more. */
export function itemsLine(items: readonly { exercise: string; item: string }[], max = 8): Bi {
  const by = new Map<string, string[]>();
  for (const i of items.slice(0, max)) by.set(i.exercise, [...(by.get(i.exercise) ?? []), i.item]);
  const more = items.length - max;
  const join = (lang: "vi" | "en"): string => [...by].map(([exercise, list]) => labelOf({ exercise, item: list.join(", ") })[lang]).join("; ");
  return { vi: `${join("vi")}${more > 0 ? ` và ${more} câu nữa` : ""}`, en: `${join("en")}${more > 0 ? ` and ${more} more` : ""}` };
}
