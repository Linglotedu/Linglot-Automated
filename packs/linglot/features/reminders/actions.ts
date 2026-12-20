import { z } from "zod";
import { biMessage, biText, defineAction, type ActionCtx, type ActionResult, type ActionView, type AnyActionDef, type Bi } from "@linglot/core";
import { addDays } from "../../src/domain/calendar.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import {
  DEADLINE_ACTION,
  ddmm,
  ddmmOfDate,
  deadlineKey,
  deadlineWindow,
  FEATURE_ID,
  hhmm,
  isNewFor,
  soonKey,
  soonWindow,
  SOON_ACTION,
  TOMORROW_ACTION,
  tomorrowKey,
  tomorrowWindow,
  type Ctx,
} from "./engine.js";
import type { RemindersSettings } from "./settings.js";

const ISO_WEEK = /^\d{4}-W\d{2}$/u;

const deadlineArgs = z.object({ classId: z.string().min(1), isoWeek: z.string().regex(ISO_WEEK) });
const sessionArgs = z.object({ sessionId: z.string().min(1) });
type DeadlineArgs = z.infer<typeof deadlineArgs>;
type SessionArgs = z.infer<typeof sessionArgs>;

/** "B2.2-2026-12-21-2000" → the class, the date and the start time. */
function parseSessionId(id: string): { classId: string; date: string; time: string } | undefined {
  const m = /^(.+)-(\d{4}-\d{2}-\d{2})-(\d{2})(\d{2})$/u.exec(id);
  return m ? { classId: m[1] as string, date: m[2] as string, time: `${m[3] as string}:${m[4] as string}` } : undefined;
}

const approvalText = (view: ActionView, classId: string, what: Bi): Bi => view.templates.both("reminder-approval", { classId, what });

const deadlineWhat = (a: DeadlineArgs): Bi => {
  const monday = mondayOfIsoWeek(a.isoWeek);
  return { vi: `nhắc hạn cuối nộp bài tuần ${ddmmOfDate(monday)}–${ddmmOfDate(addDays(monday, 6))}`, en: `a reminder of the homework deadline for the week ${ddmmOfDate(monday)}–${ddmmOfDate(addDays(monday, 6))}` };
};
const tomorrowWhat = (id: string): Bi => {
  const p = parseSessionId(id);
  const day = p === undefined ? "" : ddmmOfDate(p.date);
  return { vi: `nhắc buổi học ${p?.time ?? ""} ngày ${day}`, en: `a reminder of the ${p?.time ?? ""} lesson on ${day}` };
};
const soonWhat = (id: string): Bi => {
  const p = parseSessionId(id);
  return { vi: `nhắc buổi học ${p?.time ?? ""} ngày ${p === undefined ? "" : ddmmOfDate(p.date)} sắp bắt đầu`, en: `a reminder that the ${p?.time ?? ""} lesson on ${p === undefined ? "" : ddmmOfDate(p.date)} starts soon` };
};

const TOO_LATE: Bi = {
  vi: "Đã quá giờ nhắc nên {{me}} không đăng nữa (nhắc muộn không còn ích gì).",
  en: "The time for this reminder has passed, so {{me}} am not posting it (a late reminder helps nobody).",
};
const BY_PERSON: Bi = {
  vi: "Một người trong ban của lớp đã tự nhắc trong nhóm chính nên {{me}} không đăng nữa.",
  en: "A staff member of the class already posted this reminder in the main group, so {{me}} am not posting it.",
};
const NOT_NEEDED: Bi = {
  vi: "Buổi học không còn trong lịch (đã hủy hoặc đổi giờ) hoặc lớp không còn cần nhắc, nên {{me}} không đăng.",
  en: "The lesson is no longer on the calendar (cancelled or moved) or the class no longer needs the reminder, so {{me}} am not posting it.",
};
const SENT: Bi = { vi: "Đã đăng nhắc vào nhóm chính của lớp.", en: "The reminder was posted in the class's main group." };

/** A person already posted this reminder (the observer noted it after the step was started, for instance while BQL's approval waited). */
const doneByPerson = (ctx: Ctx, key: string): boolean => ctx.db.prepare("SELECT 1 FROM f_reminders_by_person WHERE \"key\" = ?").get(key) !== undefined;

/**
 * The post, due before `until` (the end of its window): a reminder still queued after it (quiet hours, "dừng gửi", an outage)
 * is dropped by the `send.late` observer, never sent with a time that has passed.
 */
/** `lesson`: the reminder shortly before a lesson, which the centre lets out without asking; the other posts wait for "duyệt". */
function send(actx: ActionCtx, groupId: string, b: Bi, key: string, until: Date, lesson = false): ActionResult {
  actx.send({ threadId: groupId, threadKind: "group", ...biText(b) }, { priority: 0, idempotencyKey: `${FEATURE_ID}:${key}`, deadline: until, ...(lesson ? { cleared: "lesson-reminder" as const } : {}) });
  return biMessage(SENT);
}

/**
 * `reminder.deadline`: the Saturday post (Điều 14.2, TA-5). It lists what the posted plan of that week required, from the week's
 * assignments, only when the week is `posted`; otherwise only the deadline line. Nothing is posted after the window, when a person
 * posted the reminder first, or to a class without exactly one main group.
 */
export async function deadlineRun(actx: ActionCtx, a: DeadlineArgs): Promise<ActionResult> {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("reminder.deadline needs its feature context");
  const cls = ctx.pack.classes.get(a.classId);
  if (!cls || cls.status !== "active") return biMessage(NOT_NEEDED);
  const set = ctx.settings.get<RemindersSettings>(a.classId);
  const key = deadlineKey(a.classId, a.isoWeek);
  if (ctx.clock.now().getTime() >= deadlineWindow(set, a.isoWeek).until.getTime()) return biMessage(TOO_LATE);
  if (doneByPerson(ctx, key)) return biMessage(BY_PERSON);
  const main = ctx.pack.classes.mainGroupOf(a.classId);
  if (!main.ok) return biMessage(main.reason);
  const week = ctx.pack.weeks.get(a.classId, a.isoWeek);
  const items = week?.status === "posted" ? ctx.pack.weeks.assignments(a.classId, a.isoWeek).map((x) => ({ title: x.title, due: `${ddmm(x.dueAt)} ${hhmm(x.dueAt)}` })) : [];
  const b = ctx.templates.both("reminder-deadline", { classId: a.classId, items });
  return Promise.resolve(send(actx, main.groupId, b, key, deadlineWindow(set, a.isoWeek).until));
}

/** What both session reminders check before they post: the session is still planned, the class still new, the window open, no person did it. */
function sessionGate(ctx: Ctx, sessionId: string, key: string, window: (set: RemindersSettings, date: string, s: { startAt: Date }) => { until: Date }): { ok: true; groupId: string; classId: string; startAt: Date; date: string } | { ok: false; answer: ActionResult } {
  const s = ctx.pack.calendar.get(sessionId);
  const cls = s === undefined ? undefined : ctx.pack.classes.get(s.classId);
  if (!s || s.status !== "planned" || !cls || cls.status !== "active") return { ok: false, answer: biMessage(NOT_NEEDED) };
  const set = ctx.settings.get<RemindersSettings>(s.classId);
  if (!isNewFor(cls, set, s.date)) return { ok: false, answer: biMessage(NOT_NEEDED) };
  if (ctx.clock.now().getTime() >= window(set, s.date, s).until.getTime()) return { ok: false, answer: biMessage(TOO_LATE) };
  if (doneByPerson(ctx, key)) return { ok: false, answer: biMessage(BY_PERSON) };
  const main = ctx.pack.classes.mainGroupOf(s.classId);
  if (!main.ok) return { ok: false, answer: biMessage(main.reason) };
  return { ok: true, groupId: main.groupId, classId: s.classId, startAt: s.startAt, date: s.date };
}

/** `reminder.sessionTomorrow`: the evening before a lesson of a new class (GV-5, Quy trình giáo viên 5). */
export function tomorrowRun(actx: ActionCtx, a: SessionArgs): Promise<ActionResult> {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("reminder.sessionTomorrow needs its feature context");
  const key = tomorrowKey(a.sessionId);
  const g = sessionGate(ctx, a.sessionId, key, (set, date) => tomorrowWindow(set, date));
  if (!g.ok) return Promise.resolve(g.answer);
  const b = ctx.templates.both("reminder-session-tomorrow", { classId: g.classId, time: hhmm(g.startAt), date: ddmmOfDate(g.date) });
  return Promise.resolve(send(actx, g.groupId, b, key, tomorrowWindow(ctx.settings.get<RemindersSettings>(g.classId), g.date).until));
}

/** `reminder.sessionSoon`: shortly before a lesson of a new class starts (GV-5). */
export function soonRun(actx: ActionCtx, a: SessionArgs): Promise<ActionResult> {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("reminder.sessionSoon needs its feature context");
  const key = soonKey(a.sessionId);
  const g = sessionGate(ctx, a.sessionId, key, (set, _date, s) => soonWindow(set, s));
  if (!g.ok) return Promise.resolve(g.answer);
  const set = ctx.settings.get<RemindersSettings>(g.classId);
  const b = ctx.templates.both("reminder-session-soon", { classId: g.classId, time: hhmm(g.startAt), minutes: set.soonBeforeMin });
  return Promise.resolve(send(actx, g.groupId, b, key, soonWindow(set, g).until, true));
}

/**
 * The three actions are started only by the tick (permission `scheduler`). In shadow the post is a draft; in confirm BQL is asked in
 * the control room (the bus default approver); in auto the post goes out. A reminder approved after its window closed posts nothing.
 */
export const deadlineAction = defineAction({
  id: DEADLINE_ACTION,
  feature: FEATURE_ID,
  args: deadlineArgs,
  permission: ["scheduler"],
  internal: true,
  idempotencyKey: (a) => `${a.classId}:${a.isoWeek}`,
  describeVi: (a, view) => approvalText(view, a.classId, deadlineWhat(a)).vi,
  describeEn: (a, view) => approvalText(view, a.classId, deadlineWhat(a)).en,
  run: deadlineRun,
});

export const sessionTomorrowAction = defineAction({
  id: TOMORROW_ACTION,
  feature: FEATURE_ID,
  args: sessionArgs,
  permission: ["scheduler"],
  internal: true,
  idempotencyKey: (a) => a.sessionId,
  scope: (a) => parseSessionId(a.sessionId)?.classId,
  describeVi: (a, view) => approvalText(view, parseSessionId(a.sessionId)?.classId ?? "", tomorrowWhat(a.sessionId)).vi,
  describeEn: (a, view) => approvalText(view, parseSessionId(a.sessionId)?.classId ?? "", tomorrowWhat(a.sessionId)).en,
  run: tomorrowRun,
});

export const sessionSoonAction = defineAction({
  id: SOON_ACTION,
  feature: FEATURE_ID,
  args: sessionArgs,
  permission: ["scheduler"],
  internal: true,
  idempotencyKey: (a) => a.sessionId,
  scope: (a) => parseSessionId(a.sessionId)?.classId,
  describeVi: (a, view) => approvalText(view, parseSessionId(a.sessionId)?.classId ?? "", soonWhat(a.sessionId)).vi,
  describeEn: (a, view) => approvalText(view, parseSessionId(a.sessionId)?.classId ?? "", soonWhat(a.sessionId)).en,
  run: soonRun,
});

export const remindersActions: AnyActionDef[] = [deadlineAction, sessionTomorrowAction, sessionSoonAction];
