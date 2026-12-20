import type { Bi, EnqueueResult, FeatureCtx, OutgoingMessage } from "@linglot/core";
import type { LinglotServices } from "./services.js";

type Ctx = FeatureCtx<LinglotServices>;

export type TellTeachers = {
  /** The send's idempotency key, and the task's when one is opened. */
  key: string;
  classId: string;
  text: Bi;
  /**
   * Whom the message asks: tagged with a real Zalo mention in the group. Default: the class's main teacher. A Zalo id names
   * another person ("ta": the assistant); false tags nobody (a message to the whole group).
   */
  tag?: false | "gv" | "ta" | (string & {});
  images?: string[];
  files?: string[];
  deadline?: Date;
  /** Also open a teacher task under the same key: the follow-ups ("đã nhận được chưa", reminders) are then sent by teacher-watch. */
  task?: true | { every?: number; /** What to repeat in a reminder; default `text`. */ text?: Bi };
};

export type ToldTeachers = { ok: true; /** Sent to the teacher alone, because the class has no confirmed teacher group. */ direct: boolean; send: EnqueueResult } | { ok: false; reason: Bi };

/**
 * Writes to a class's teachers: in the class's teacher group, tagging the one asked; to the main teacher alone while the class
 * has no confirmed teacher group (`classes.teacherGroupOf`). The one way a feature reaches teachers: never the centre-wide
 * GV LINGLOT ONLINE. `ok: false` when there is nobody to write to; the caller tells the operations group.
 */
export function tellTeachers(ctx: Ctx, o: TellTeachers): ToldTeachers {
  const to = ctx.pack.classes.teacherGroupOf(o.classId);
  if (!to.ok) return to;
  const cls = ctx.pack.classes.get(o.classId);
  const asked = o.tag === false ? undefined : o.tag === undefined || o.tag === "gv" ? cls?.gvId : o.tag === "ta" ? (cls?.ta === "bot" ? undefined : cls?.ta) : o.tag;
  const direct = to.threadKind === "user";
  const message: OutgoingMessage = {
    threadId: to.groupId,
    threadKind: to.threadKind,
    text: o.text.vi,
    textEn: o.text.en,
    ...(asked !== undefined && !direct ? { mentionIds: [asked] } : {}),
    ...(o.images ? { images: o.images } : {}),
    ...(o.files ? { files: o.files } : {}),
  };
  const send = ctx.send(message, { idempotencyKey: o.key, priority: 1, ...(o.deadline ? { deadline: o.deadline } : {}) });
  // A draft (trial mode) asked nobody anything, so nobody is followed up.
  if (o.task !== undefined && !send.dropped && ctx.pack.modeOf(ctx.feature) !== "shadow") {
    const t = o.task === true ? {} : o.task;
    ctx.pack.teacherTasks.open({
      key: o.key, classId: o.classId, text: t.text ?? o.text, outboxId: send.id,
      ...(asked !== undefined ? { personId: asked } : direct ? { personId: to.groupId } : {}), ...(t.every !== undefined ? { every: t.every } : {}),
    });
  }
  return { ok: true, direct, send };
}
