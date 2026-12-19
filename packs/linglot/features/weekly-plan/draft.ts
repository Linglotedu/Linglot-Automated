import { vnDate, vnParts, type Bi } from "@linglot/core";
import { addDays, vnDay, weekdayOf, type SessionRecord } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import type { AssignmentKind } from "../../src/domain/events.js";
import { parseHm } from "../../src/domain/text.js";
import { dueDatesFor, mondayOfIsoWeek, type SupplementaryItem } from "../../src/domain/weeks.js";

/** The homework a plan creates, once the plan is posted (`WeekStore.addAssignment` takes it with the plan's week). */
export type NewAssignment = { kind: AssignmentKind; title: string; dueAt: Date; sessionId?: string };

export type PlanDay = { label: Bi; tasks: string[] };

export type Plan = { header: string; days: PlanDay[]; assignments: NewAssignment[] };

export const DAY_LABELS: Bi[] = [
  { vi: "Thứ 2", en: "Mon" },
  { vi: "Thứ 3", en: "Tue" },
  { vi: "Thứ 4", en: "Wed" },
  { vi: "Thứ 5", en: "Thu" },
  { vi: "Thứ 6", en: "Fri" },
  { vi: "Thứ 7", en: "Sat" },
  { vi: "CN", en: "Sun" },
];

const pad = (n: number): string => String(n).padStart(2, "0");
const hhmmOf = (d: Date): string => `${pad(vnParts(d).hh)}:${pad(vnParts(d).mm)}`;
/** dd/mm of a yyyy-mm-dd date. */
export const ddmmOf = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

/** The Vietnam instant of a calendar day at `hhmm`. */
function at(date: string, hhmm: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hhmm);
  return vnDate(y, m, d, h, min);
}

/** The due instant moved to `weekday` of the week it falls in (a class that hands in on another day), at 23:59. */
function onWeekday(due: Date, weekday: number | undefined): Date {
  if (weekday === undefined) return due;
  const day = vnDay(due);
  return at(addDays(day, weekday - weekdayOf(day)), "23:59");
}

export type BuildPlanInput = {
  cls: ClassRecord;
  /** The week the plan is for, "2026-W53". */
  week: string;
  /**
   * The class's sessions that matter to the week: those inside it (the lessons) and those of the week before (their
   * homework may fall due inside it). Cancelled and superseded sessions are left out by the caller.
   */
  sessions: SessionRecord[];
  saturdayDeadline: string;
  supplementary: SupplementaryItem[];
  dueOverrides?: { k12?: number | undefined; workbook?: number | undefined } | undefined;
};

/**
 * The week's plan in the KẾ HOẠCH format: a header (class, dates, session times, whether there is supplementary work),
 * then Thứ 2…CN with the tasks of each day and their due dates (feature architecture §2.2). Pure. A session's K12 and
 * Workbook are tasks of the day they fall due, which may be in this week for a session of the week before. Shadowing, the
 * summary and the notebook, and the supplementary work, are due at the Saturday deadline.
 */
export function buildPlan(o: BuildPlanInput): Plan {
  const monday = mondayOfIsoWeek(o.week);
  const sunday = addDays(monday, 6);
  const dayOf = (date: string): number => Date.parse(`${date}T00:00:00Z`) / 86_400_000 - Date.parse(`${monday}T00:00:00Z`) / 86_400_000;
  const inWeek = (date: string): boolean => date >= monday && date <= sunday;
  const days: PlanDay[] = DAY_LABELS.map((label) => ({ label, tasks: [] }));
  const assignments: NewAssignment[] = [];
  const add = (date: string, task: string): void => {
    const day = days[dayOf(date)];
    if (day && !day.tasks.includes(task)) day.tasks.push(task);
  };
  const sessions = [...o.sessions].sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  const lessons = sessions.filter((s) => inWeek(s.date));
  const no = (s: SessionRecord): string => (s.n === undefined ? "" : ` ${s.n}`);
  const lesson = (s: SessionRecord): string => (s.n === undefined ? "" : ` buổi ${s.n}`);
  const saturday = at(addDays(monday, 5), o.saturdayDeadline);

  // The lessons of the week.
  for (const s of lessons) add(s.date, `Buổi học${no(s)} (${hhmmOf(s.startAt)}–${hhmmOf(s.endAt)}): học bài, nhận Workbook`);
  // The homework that falls due inside the week, from any session near it.
  for (const s of sessions) {
    const due = dueDatesFor({ date: s.date, weekday: weekdayOf(s.date) }, o.saturdayDeadline);
    const k12 = onWeekday(due.k12, o.dueOverrides?.k12);
    const workbook = onWeekday(due.workbook, o.dueOverrides?.workbook);
    const when = (d: Date): string => `hạn ${hhmmOf(d)}`;
    if (inWeek(vnDay(k12))) {
      add(vnDay(k12), `Nộp bài K12${lesson(s)} (${when(k12)})`);
      assignments.push({ kind: "k12", title: `K12${lesson(s)} (${ddmmOf(s.date)})`, dueAt: k12, sessionId: s.id });
    }
    if (inWeek(vnDay(workbook))) {
      add(vnDay(workbook), `Nộp Workbook${lesson(s)} (${when(workbook)})`);
      assignments.push({ kind: "workbook", title: `Workbook${lesson(s)} (${ddmmOf(s.date)})`, dueAt: workbook, sessionId: s.id });
    }
  }
  // The weekly work and the Saturday deadline.
  const satDay = addDays(monday, 5);
  const satTime = hhmmOf(saturday);
  if (lessons.length > 0 || assignments.length > 0) {
    add(satDay, `Nộp Shadowing, Tóm tắt, Vở ghi (hạn ${satTime})`);
    for (const [kind, title] of [["shadowing", "Shadowing"], ["summary", "Tóm tắt"], ["notebook", "Vở ghi"]] as const) {
      assignments.push({ kind, title: `${title} tuần ${ddmmOf(monday)}`, dueAt: saturday });
    }
  }
  if (o.supplementary.length > 0) {
    add(satDay, `Nộp bài bổ trợ (hạn ${satTime})`);
    assignments.push({ kind: "supplementary", title: `Bài bổ trợ tuần ${ddmmOf(monday)}`, dueAt: saturday });
  }
  add(satDay, `Hạn cuối bổ sung bài còn thiếu (${satTime})`);

  const times = lessons.map((s) => `${DAY_LABELS[weekdayOf(s.date) - 1]?.vi ?? ""} ${hhmmOf(s.startAt)}–${hhmmOf(s.endAt)}`);
  const header = [
    `KẾ HOẠCH TUẦN LỚP ${o.cls.id} (${ddmmOf(monday)}–${ddmmOf(sunday)})`,
    `Giờ học: ${times.length > 0 ? times.join("; ") : "không có buổi học trong tuần"}`,
    o.supplementary.length > 0 ? `Bài bổ trợ: ${o.supplementary.length} mục, gửi ngay sau kế hoạch này` : "Tuần này không có bài bổ trợ",
  ].join("\n");
  assignments.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
  return { header, days, assignments };
}

/** The plan as the text people read: the header, then a line for each day that has tasks (labels in the language asked). */
export function renderPlan(p: { header: string; days: PlanDay[] }, lang: "vi" | "en"): string {
  const lines = p.days.filter((d) => d.tasks.length > 0).map((d) => `${d.label[lang]}: ${d.tasks.join("; ")}`);
  return [p.header, "", ...lines].join("\n");
}

/**
 * The plan without any mention of supplementary work: the header line about it, the Saturday "Nộp bài bổ trợ" task and the
 * `supplementary` assignment. Used when the plan goes out alone (BQL's decision, Điều 15), so students are told of no work
 * that is never posted.
 */
export function withoutSupplementary<T extends { header: string; days: PlanDay[]; assignments: { kind: string }[] }>(p: T): T {
  return {
    ...p,
    header: p.header.split("\n").filter((l) => !l.includes("bổ trợ")).join("\n"),
    days: p.days.map((d) => ({ ...d, tasks: d.tasks.filter((t) => !t.includes("bổ trợ")) })),
    assignments: p.assignments.filter((a) => a.kind !== "supplementary"),
  };
}
