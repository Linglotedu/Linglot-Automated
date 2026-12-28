import { z } from "zod";
import { biMessage, biText, defineAction, type ActionCtx, type ActionResult, type ActionView, type AnyActionDef, type Bi } from "@linglot/core";
import { isOneToOne } from "../../src/class-id.js";
import { FEATURE_ID, hhmm, soonKey, SOON_ACTION, type Ctx } from "./engine.js";

const sessionArgs = z.object({ sessionId: z.string().min(1) });
type SessionArgs = z.infer<typeof sessionArgs>;

/** "B2.2-2026-12-21-2000" → the class, the day (dd/mm) and the start time. */
function parseSessionId(id: string): { classId: string; date: string; time: string } {
  const m = /^(.+)-\d{4}-(\d{2})-(\d{2})-(\d{2})(\d{2})$/u.exec(id);
  return m ? { classId: m[1] as string, date: `${m[3] as string}/${m[2] as string}`, time: `${m[4] as string}:${m[5] as string}` } : { classId: "", date: "", time: "" };
}

/** The line itself: to a class, or to its one learner. */
const lineFor = (templates: ActionView["templates"], classId: string): Bi => templates.both("reminder-session-soon", { one: isOneToOne(classId), many: !isOneToOne(classId) });

function approvalText(view: ActionView, a: SessionArgs): Bi {
  const s = parseSessionId(a.sessionId);
  return view.templates.both("reminder-approval", { ...s, text: lineFor(view.templates, s.classId) });
}

const TOO_LATE: Bi = {
  vi: "Đã đến giờ học nên {{me}} không đăng nữa (nhắc muộn không còn ích gì).",
  en: "The lesson has started, so {{me}} am not posting it (a late reminder helps nobody).",
};
const NOT_NEEDED: Bi = {
  vi: "Buổi học không còn trong lịch (đã hủy hoặc đổi giờ), nên {{me}} không đăng.",
  en: "The lesson is no longer on the calendar (cancelled or moved), so {{me}} am not posting it.",
};

/**
 * `reminder.sessionSoon`: the one line before a lesson, in the class's main group (BS-1 §6, §13). One of the three posts the centre
 * lets out without asking (`cleared`). The calendar is read again: a lesson cancelled, moved or begun meanwhile gets nothing. A
 * reminder still queued when the lesson starts is dropped by the `send.late` observer.
 */
function soonRun(actx: ActionCtx, a: SessionArgs): Promise<ActionResult> {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("reminder.sessionSoon needs its feature context");
  const s = ctx.pack.calendar.get(a.sessionId);
  if (!s || s.status !== "planned" || ctx.pack.classes.get(s.classId)?.status !== "active") return Promise.resolve(biMessage(NOT_NEEDED));
  if (ctx.clock.now().getTime() >= s.startAt.getTime()) return Promise.resolve(biMessage(TOO_LATE));
  const main = ctx.pack.classes.mainGroupOf(s.classId);
  if (!main.ok) return Promise.resolve(biMessage(main.reason));
  actx.send(
    { threadId: main.groupId, threadKind: "group", ...biText(lineFor(ctx.templates, s.classId)) },
    { priority: 0, idempotencyKey: `${FEATURE_ID}:${soonKey(s.id)}`, deadline: s.startAt, cleared: "lesson-reminder" },
  );
  return Promise.resolve(biMessage({ vi: `Đã nhắc lớp ${s.classId} buổi học ${hhmm(s.startAt)}.`, en: `Class ${s.classId} was reminded of its ${hhmm(s.startAt)} lesson.` }));
}

/** Started only by the tick. In shadow the post is a draft; in confirm the management is asked first; in auto it goes out. */
const sessionSoonAction = defineAction({
  id: SOON_ACTION,
  feature: FEATURE_ID,
  args: sessionArgs,
  permission: ["scheduler"],
  internal: true,
  idempotencyKey: (a) => a.sessionId,
  scope: (a) => parseSessionId(a.sessionId).classId || undefined,
  describeVi: (a, view) => approvalText(view, a).vi,
  describeEn: (a, view) => approvalText(view, a).en,
  run: soonRun,
});

export const remindersActions: AnyActionDef[] = [sessionSoonAction];
