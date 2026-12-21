import { z } from "zod";
import { biMessage, biText, defineAction, type ActionCtx, type ActionResult, type AnyActionDef, type Bi } from "@linglot/core";
import { FEATURE_ID, given, NOTIFY_ACTION, type Ctx } from "./engine.js";

const notifyArgs = z.object({
  /** `<classId>:<date>:<studentId>`: one message per child per lesson day. */
  key: z.string().min(1),
  classId: z.string().min(1),
  studentId: z.string().min(1),
  sessionId: z.string().min(1),
  name: z.string().min(1),
  link: z.string().min(1),
});
type NotifyArgs = z.infer<typeof notifyArgs>;

const NOT_SENT: Bi = {
  vi: "Không nhắn học sinh nữa: buổi học đã kết thúc, nhóm riêng đã tắt hoặc chưa rõ, hoặc không còn đúng một nhóm riêng của em.",
  en: "The student is not written to: the lesson is over, the private group is switched off or unclear, or the student no longer has exactly one private group.",
};
const SENT: Bi = { vi: "Đã nhắn học sinh vào nhóm riêng.", en: "The student was written to in the private group." };

/**
 * `late.notify`: the one message a late or absent child gets, in their private group, with today's room link. Started only by the
 * observer (permission `scheduler`). It checks again at the moment it runs, because in confirm mode an approval may come later:
 * the lesson still on, the family not switched off, the group still the one confirmed. The send is due before the lesson ends and
 * has a fixed key, so nothing goes out twice and a message stuck in the queue is dropped as late.
 */
export function notifyRun(actx: ActionCtx, a: NotifyArgs): Promise<ActionResult> {
  const ctx = actx.feature as Ctx | undefined;
  if (!ctx) throw new Error("late.notify needs its feature context");
  const session = ctx.pack.calendar.get(a.sessionId);
  const fam = ctx.pack.families.familyOf(a.studentId);
  if (!session || session.endAt.getTime() <= ctx.clock.now().getTime() || !fam || !ctx.pack.families.isOn(a.studentId)) return Promise.resolve(biMessage(NOT_SENT));
  const b = ctx.templates.both("late-notify", { name: given(a.name), link: a.link });
  actx.send({ threadId: fam.threadId, threadKind: "group", ...biText(b) }, { priority: 0, idempotencyKey: `${FEATURE_ID}:notify:${a.key}`, deadline: session.endAt });
  return Promise.resolve(biMessage(SENT));
}

export const notifyAction = defineAction({
  id: NOTIFY_ACTION,
  feature: FEATURE_ID,
  args: notifyArgs,
  permission: ["scheduler"],
  internal: true,
  idempotencyKey: (a) => a.key,
  scope: (a) => a.classId,
  describeVi: (a, view) => view.templates.both("late-approval", { name: a.name, classId: a.classId }).vi,
  describeEn: (a, view) => view.templates.both("late-approval", { name: a.name, classId: a.classId }).en,
  run: notifyRun,
});

export const lateStudentsActions: AnyActionDef[] = [notifyAction];
