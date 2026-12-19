import { isoWeekVn, vnDate, vnParts, type Bi, type FeatureCtx, type Requester, type ToneAudience } from "@linglot/core";
import { addDays, vnDay, weekdayOf } from "../../src/domain/calendar.js";
import { levelOf } from "../../src/domain/classes.js";
import type { AssignmentKind, LinglotEvents } from "../../src/domain/events.js";
import type { Score } from "../../src/domain/scores.js";
import { nextIsoWeek } from "../../src/domain/submissions.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import type { LinglotServices } from "../../src/services.js";
import type { FamilyQaSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "family-qa";

/** A family's own threads: the student's private group and a 1-1 class group. */
const FAMILY_KINDS = new Set(["private", "one_to_one"]);
const DAY = 86_400_000;

/** How each kind of homework is named to families. */
export const KIND_NAMES: Record<AssignmentKind, Bi> = {
  workbook: { vi: "Workbook", en: "Workbook" },
  k12: { vi: "K12", en: "K12" },
  shadowing: { vi: "Shadowing", en: "Shadowing" },
  summary: { vi: "Tóm tắt", en: "Summary" },
  notebook: { vi: "Vở ghi", en: "Notebook" },
  supplementary: { vi: "bài bổ trợ", en: "supplementary work" },
  test: { vi: "bài kiểm tra", en: "test" },
};

const WEEKDAY_VI = ["", "thứ 2", "thứ 3", "thứ 4", "thứ 5", "thứ 6", "thứ 7", "chủ nhật"];
const WEEKDAY_EN = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** dd/mm of a calendar day (yyyy-mm-dd). */
export const ddmmOf = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
/** "thứ 5, 24/12" / "Thursday 24/12" of a calendar day. */
export const dayText = (date: string): Bi => {
  const wd = weekdayOf(date);
  return { vi: `${WEEKDAY_VI[wd] ?? ""}, ${ddmmOf(date)}`, en: `${WEEKDAY_EN[wd] ?? ""} ${ddmmOf(date)}` };
};
/** hh:mm of a Vietnam instant. */
export const hhmmOf = (d: Date): string => {
  const p = vnParts(d);
  return `${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")}`;
};
/** "21/12–27/12": the Monday to Sunday of an ISO week. */
export const weekSpan = (isoWeek: string): string => {
  const monday = mondayOfIsoWeek(isoWeek);
  return `${ddmmOf(monday)}–${ddmmOf(addDays(monday, 6))}`;
};
const join = (items: Bi[], sep = ", "): Bi => ({ vi: items.map((x) => x.vi).join(sep), en: items.map((x) => x.en).join(sep) });

/** The ISO week before `isoWeek`. */
export function previousIsoWeek(isoWeek: string): string {
  const [y, m, d] = addDays(mondayOfIsoWeek(isoWeek), -7).split("-").map(Number) as [number, number, number];
  return isoWeekVn(vnDate(y, m, d, 12));
}

/** The given name ("Phạm Minh Hiền" → "Hiền"). */
export const givenName = (full: string): string => full.trim().split(/\s+/u).at(-1) ?? full;

// --- whose child -------------------------------------------------------------------------------------------------------------

/** A child of a confirmed family thread. */
export type Child = { studentId: string; classId: string; threadId: string };

/**
 * Where a family member asks, and about which child. The child always comes from the thread a person confirmed (M23),
 * never from the words: in a family's private or 1-1 group, its child; in a class main group, the child of the one
 * confirmed family group of that class the sender belongs to (none or several: no child).
 */
export type Place =
  | { kind: "family"; child: Child; audience: ToneAudience }
  | { kind: "main"; classId: string; child?: Child; audience: ToneAudience }
  | { kind: "other" };

export function placeOf(ctx: Ctx, r: Requester): Place {
  if (r.kind !== "person") return { kind: "other" };
  const g = ctx.directory.group(r.threadId);
  if (!g?.active || g.classId === undefined) return { kind: "other" };
  const audience: ToneAudience = ctx.directory.memberRole(r.threadId, r.zaloId)?.role === "hs" ? "student" : "parent";
  if (FAMILY_KINDS.has(g.kind)) {
    const c = ctx.pack.families.childOf(r.threadId);
    return c ? { kind: "family", child: { ...c, threadId: r.threadId }, audience } : { kind: "other" };
  }
  if (g.kind !== "main" || !g.confirmed) return { kind: "other" };
  const classId = g.classId;
  const children = ctx.directory
    .groupsOfClass(classId)
    .filter((f) => f.active && FAMILY_KINDS.has(f.kind) && ctx.directory.memberRole(f.zaloId, r.zaloId) !== null)
    .flatMap((f) => {
      const c = ctx.pack.families.childOf(f.zaloId);
      return c?.classId === classId ? [{ ...c, threadId: f.zaloId }] : [];
    });
  const unique = [...new Map(children.map((c) => [c.studentId, c])).values()];
  return { kind: "main", classId, ...(unique.length === 1 ? { child: unique[0] as Child } : {}), audience };
}

/** The class a family member's question is about: the family thread's, or the main group's. */
export const classOfPlace = (p: Place): string | undefined => (p.kind === "family" ? p.child.classId : p.kind === "main" ? p.classId : undefined);

// --- facts and the template data of each tool ------------------------------------------------------------------------------

/** What a tool knows, for the composer (`facts`) and for its template (`data`, the same facts as the template reads them). */
export type Answer = { template: string; facts: Record<string, unknown>; data: Record<string, unknown> };

const nameOf = (ctx: Ctx, studentId: string): { full: string; given: string } => {
  const full = ctx.pack.students.get(studentId)?.name ?? "";
  return { full, given: full === "" ? "" : givenName(full) };
};

/**
 * The student's homework of the week: what was handed in (late or not) and what is still missing, with due days and
 * extensions. The current week's work; on a Monday before anything is set for it, last week's.
 */
export function homeworkStatus(ctx: Ctx, studentId: string, classId: string): Answer {
  let week = isoWeekVn(ctx.clock.now());
  if (ctx.pack.weeks.assignments(classId, week).length === 0) week = previousIsoWeek(week);
  const list = ctx.pack.weeks.assignments(classId, week);
  const subs = [...ctx.pack.submissions.forWeek(classId, week), ...ctx.pack.submissions.forWeek(classId, nextIsoWeek(week))].filter((s) => s.studentId === studentId);
  const name = nameOf(ctx, studentId);
  const done: Bi[] = [];
  const missing: Bi[] = [];
  const facts: Record<string, unknown>[] = [];
  for (const a of list) {
    const k = KIND_NAMES[a.kind];
    const got = subs.filter((s) => s.assignmentId === a.id);
    const ext = ctx.pack.submissions.extensionOf(studentId, a.id);
    const due = dayText(vnDay(ext?.dueAt ?? a.dueAt));
    if (got.length > 0) {
      const late = got.every((s) => s.late);
      done.push(late ? { vi: `${k.vi} (nộp muộn)`, en: `${k.en} (late)` } : k);
      facts.push({ kind: k.en, title: a.title, status: late ? "handed in late" : "handed in" });
    } else {
      missing.push(ext ? { vi: `${k.vi} (được gia hạn đến ${due.vi})`, en: `${k.en} (extended to ${due.en})` } : { vi: `${k.vi} (hạn ${due.vi})`, en: `${k.en} (due ${due.en})` });
      facts.push({ kind: k.en, title: a.title, status: "missing", due: due.vi, dueEn: due.en, ...(ext ? { extended: true } : {}) });
    }
  }
  const unplaced = subs.filter((s) => s.assignmentId === undefined).length;
  const span = weekSpan(week);
  const data = {
    name: name.given,
    classId,
    week: span,
    none: list.length === 0,
    some: list.length > 0,
    hasDone: done.length > 0,
    hasMissing: missing.length > 0,
    both: done.length > 0 && missing.length > 0,
    allDone: list.length > 0 && missing.length === 0,
    done: join(done),
    missing: join(missing),
    unplaced: unplaced > 0,
  };
  return {
    template: "status",
    data,
    facts: { student: name.given, studentFullName: name.full, classId, week: span, assignments: facts, photosNotPlacedYet: unplaced },
  };
}

/** The class's next lessons (the coming 7 days, else the next one), lessons cancelled in that time, breaks, and today's link. */
export function scheduleNext(ctx: Ctx, classId: string): Answer {
  const now = ctx.clock.now();
  const week = ctx.pack.calendar.list(classId, now, new Date(now.getTime() + 7 * DAY));
  let planned = week.filter((s) => s.status === "planned" || s.status === "held").filter((s) => s.endAt.getTime() > now.getTime());
  if (planned.length === 0) planned = ctx.pack.calendar.list(classId, now, new Date(now.getTime() + 60 * DAY), { status: ["planned"] }).slice(0, 1);
  const cancelled = week.filter((s) => s.status === "cancelled");
  const today = vnDay(now);
  const until = vnDay(new Date(now.getTime() + 30 * DAY));
  const breaks = ctx.pack.classes.breaksOf(classId).filter((b) => b.to >= today && b.from <= until);
  const lesson = (s: { date: string; startAt: Date }): Bi => {
    const d = dayText(s.date);
    return { vi: `${d.vi} lúc ${hhmmOf(s.startAt)}`, en: `${d.en} at ${hhmmOf(s.startAt)}` };
  };
  const linkToday = planned.find((s) => s.date === today && s.zoomLinkAt !== undefined);
  const brk = breaks.map((b) => ({ vi: `từ ${ddmmOf(b.from)} đến ${ddmmOf(b.to)}`, en: `from ${ddmmOf(b.from)} to ${ddmmOf(b.to)}` }));
  const data = {
    classId,
    hasNext: planned.length > 0,
    noNext: planned.length === 0,
    lessons: join(planned.slice(0, 4).map(lesson), "; "),
    hasCancelled: cancelled.length > 0,
    cancelled: join(cancelled.map((s) => dayText(s.date))),
    hasBreak: breaks.length > 0,
    breaks: join(brk, "; "),
    linkPosted: linkToday !== undefined,
    linkAt: linkToday?.zoomLinkAt === undefined ? "" : hhmmOf(linkToday.zoomLinkAt),
  };
  return {
    template: "schedule",
    data,
    facts: {
      classId,
      nextLessons: planned.slice(0, 4).map((s) => ({ day: dayText(s.date).vi, dayEn: dayText(s.date).en, time: hhmmOf(s.startAt) })),
      cancelledLessons: cancelled.map((s) => dayText(s.date).vi),
      breaks: breaks.map((b) => ({ from: ddmmOf(b.from), to: ddmmOf(b.to) })),
      ...(linkToday?.zoomLinkAt !== undefined ? { todaysLinkPostedInMainGroupAt: hhmmOf(linkToday.zoomLinkAt) } : {}),
    },
  };
}

/** The week's plan as the bot posted it in the main group; posted by a person (text unknown); or not posted yet. */
export function weekPlan(ctx: Ctx, classId: string): Answer {
  const week = isoWeekVn(ctx.clock.now());
  const w = ctx.pack.weeks.get(classId, week);
  const posted = w?.planPostedAt !== undefined && (w.planText ?? "") !== "";
  const byPerson = !posted && w?.postedByPerson !== undefined;
  const data = { classId, week: weekSpan(week), posted, byPerson, notPosted: !posted && !byPerson, plan: posted ? (w?.planText ?? "") : "" };
  return {
    template: "week-plan",
    data,
    facts: { classId, week: weekSpan(week), ...(posted ? { postedPlan: w?.planText } : byPerson ? { planPostedByTeacherInMainGroup: true } : { planPosted: false }) },
  };
}

const scoreText = (s: Score): Bi => {
  const k = KIND_NAMES[s.kind];
  const parts: string[] = [];
  if (s.level !== undefined) parts.push(s.level);
  if (s.correct !== undefined && s.assigned !== undefined) parts.push(`${s.correct}/${s.assigned}`);
  else if (s.value !== undefined) parts.push(String(s.value));
  const v = s.level !== undefined && parts.length > 1 ? `${parts[0] ?? ""} (${parts[1] ?? ""})` : parts.join(" ");
  return { vi: `${k.vi} ${v}`, en: `${k.en} ${v}` };
};

/** The weeks of a class whose stats were posted, latest first. */
export function postedWeeks(ctx: Ctx, classId: string, limit: number): string[] {
  const rows = ctx.db.prepare("SELECT iso_week FROM f_family_qa_stats_posted WHERE class_id = ? ORDER BY iso_week DESC LIMIT ?").all(classId, limit) as { iso_week: string }[];
  return rows.map((r) => r.iso_week);
}

/**
 * The student's scores of the last weeks whose stats were posted in the main group (at most 3): a family is told only
 * what the class's approved stats already showed. `all` (staff): also the scores recorded since, marked not posted.
 */
export function scoresOf(ctx: Ctx, studentId: string, classId: string, o: { all?: boolean } = {}): Answer {
  const posted = postedWeeks(ctx, classId, 3);
  const name = nameOf(ctx, studentId);
  const line = (week: string, mark: Bi): Bi => {
    const mine = ctx.pack.scores.forWeek(classId, week).filter((s) => s.studentId === studentId);
    const span = weekSpan(week);
    if (mine.length === 0) return { vi: `tuần ${span}: chưa có điểm${mark.vi}`, en: `week ${span}: no score${mark.en}` };
    const all = join(mine.map(scoreText));
    return { vi: `tuần ${span}: ${all.vi}${mark.vi}`, en: `week ${span}: ${all.en}${mark.en}` };
  };
  const lines = posted.map((w) => line(w, { vi: "", en: "" }));
  if (o.all === true) {
    const current = isoWeekVn(ctx.clock.now());
    for (const w of [current, previousIsoWeek(current)]) {
      if (!posted.includes(w) && ctx.pack.scores.forWeek(classId, w).some((s) => s.studentId === studentId)) {
        lines.unshift(line(w, { vi: " (chưa gửi nhóm lớp)", en: " (not posted yet)" }));
      }
    }
  }
  const data = { name: name.given, classId, has: lines.length > 0, none: lines.length === 0, scores: join(lines, "; ") };
  return {
    template: "scores",
    data,
    facts: {
      student: name.given,
      studentFullName: name.full,
      classId,
      postedWeeks: posted.map((w) => ({ week: weekSpan(w), scores: ctx.pack.scores.forWeek(classId, w).filter((s) => s.studentId === studentId).map((s) => scoreText(s).vi) })),
    },
  };
}

/** What BQL set for the class's level (`family-qa.howto`); undefined when nothing is set. */
export function howtoOf(ctx: Ctx, classId: string): string | undefined {
  const level = ctx.pack.classes.get(classId)?.level ?? levelOf(classId);
  if (level === undefined) return undefined;
  const text = ctx.settings.get<FamilyQaSettings>(classId).howto[level].trim();
  return text === "" ? undefined : text;
}

// --- observer --------------------------------------------------------------------------------------------------------------

export function onStatsPosted(ctx: Ctx, e: LinglotEvents["stats.posted"]): void {
  ctx.db
    .prepare("INSERT INTO f_family_qa_stats_posted (class_id, iso_week, posted_by, posted_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .run(e.classId, e.isoWeek, e.by, new Date(e.at).toISOString());
}
