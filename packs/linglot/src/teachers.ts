import { vnDate, vnParts, type Bi, type EnqueueResult, type FeatureCtx, type OutgoingMessage } from "@linglot/core";
import { vnDay } from "./domain/calendar.js";
import { parseHm } from "./domain/text.js";
import type { LinglotServices } from "./services.js";

type Ctx = FeatureCtx<LinglotServices>;

export type TellTeachers = {
  /** The send's idempotency key, and the task's when one is opened. */
  key: string;
  classId: string;
  text: Bi;
  /**
   * Whom the message asks: tagged with a real Zalo mention in the group. Default ("gv"): the class's main teacher, or whoever is
   * named in their place (`People.askedOf`). A Zalo id names another person ("ta": the assistant); false tags nobody (a message to
   * the whole group).
   */
  tag?: false | "gv" | "ta" | (string & {});
  /** Tagged before the one asked: the colleague the management gave the work to meanwhile. */
  colleague?: string;
  /** Tagged as well, with `tag: false` alone: whom a colleague wants tagged in it. */
  people?: string[];
  /** The management ordered this very message: it goes also to a class he has not started with. */
  ordered?: true;
  images?: string[];
  files?: string[];
  deadline?: Date;
  /** Nobody to write to: the operations group gets it instead, once. For a caller that has nothing of its own to say there. */
  orOperations?: true;
  /** Also open a teacher task under the same key: the follow-ups ("đã nhận được chưa", reminders) are then sent by teacher-watch. */
  task?: true | { every?: number; /** What to repeat in a reminder; default `text`. */ text?: Bi };
};

export type ToldTeachers = { ok: true; /** Sent to the teacher alone, because the class has no confirmed teacher group. */ direct: boolean; send: EnqueueResult } | { ok: false; reason: Bi };

/**
 * Writes to a class's teachers: in the class's teacher group, tagging the one asked; to the main teacher alone while the class
 * has no confirmed teacher group (`classes.teacherGroupOf`). The one way a feature reaches teachers: never the centre-wide
 * GV LINGLOT ONLINE. `ok: false` when there is nobody to write to; the caller tells the operations group, or `orOperations` does.
 */
export function tellTeachers(ctx: Ctx, o: TellTeachers): ToldTeachers {
  const to = ctx.pack.classes.teacherGroupOf(o.classId);
  if (!to.ok) {
    if (o.orOperations) {
      ctx.pack.askOperations({
        key: `nobody:${o.key}`, feature: ctx.feature, classId: o.classId,
        text: { vi: `Lớp ${o.classId} {{me}} chưa biết nhắn thầy cô nào nên gửi ở đây ạ:\n${o.text.vi}`, en: `I do not know which teacher of ${o.classId} to write to, so here it is:\n${o.text.en}` },
      });
    }
    return to;
  }
  const cls = ctx.pack.classes.get(o.classId);
  const asked = o.tag === false ? undefined : o.tag === undefined || o.tag === "gv" ? ctx.pack.people.askedOf(o.classId) : o.tag === "ta" ? (cls?.ta === "bot" ? undefined : cls?.ta) : o.tag;
  const direct = to.threadKind === "user";
  const tagged = direct ? [] : [o.colleague, asked, ...(o.people ?? [])].filter((id) => id !== undefined);
  const draft = o.ordered !== true && ctx.pack.modeOf(ctx.feature, o.classId) === "shadow";
  const message: OutgoingMessage = {
    threadId: to.groupId,
    threadKind: to.threadKind,
    text: o.text.vi,
    textEn: o.text.en,
    ...(tagged.length > 0 ? { mentionIds: tagged } : {}),
    ...(o.images ? { images: o.images } : {}),
    ...(o.files ? { files: o.files } : {}),
  };
  const send = ctx.send(message, { idempotencyKey: o.key, priority: 1, ...(o.deadline ? { deadline: o.deadline } : {}), ...(draft ? { draft: true } : o.ordered === true ? { asked: true } : {}) });
  // A draft (trial mode) asked nobody anything, so nobody is followed up.
  if (o.task !== undefined && !send.dropped && !draft) {
    const t = o.task === true ? {} : o.task;
    ctx.pack.teacherTasks.open({
      key: o.key, classId: o.classId, text: t.text ?? o.text, outboxId: send.id,
      ...(asked !== undefined ? { personId: asked } : direct ? { personId: to.groupId } : {}), ...(t.every !== undefined ? { every: t.every } : {}),
    });
  }
  return { ok: true, direct, send };
}

/** The students of a class whose family or teacher said they would not be there that day. */
export const awayOn = (ctx: Ctx, classId: string, date: string): string[] =>
  ctx.pack.students.list(classId).filter((s) => ctx.pack.attendance.away(s.id, date)).map((s) => s.name);

/**
 * How a teacher is addressed: "Cô Lan" first and then "cô"; "Cô (Thầy)" and then "thầy (cô)" while nobody said which.
 * `addr` in the middle of a sentence, `Addr` at its start.
 */
export function addressOf(ctx: Ctx, personId: string | undefined): { teacher: string; addr: Bi; Addr: Bi } {
  const teacher = ctx.pack.people.callOf(personId ?? "");
  const vi = teacher.startsWith("Cô (Thầy)") ? "thầy (cô)" : (teacher.split(" ")[0] ?? "").toLocaleLowerCase("vi");
  return { teacher, addr: { vi, en: "you" }, Addr: { vi: vi.charAt(0).toLocaleUpperCase("vi") + vi.slice(1), en: "you" } };
}

/**
 * When teachers are left alone (settings `teacher-watch.quietFrom` and `quietUntil`, 22:30 to 07:00, in minutes of the day) and
 * how long after a message they are not approached again (`seenAfterMin`).
 */
function manners(ctx: Ctx, classId: string): { from: number; until: number; apart: number } {
  let set = { quietFrom: "22:30", quietUntil: "07:00", seenAfterMin: 60 };
  try {
    set = ctx.pack.settings.effective<typeof set>("teacher-watch", classId);
  } catch {
    // The teacher-watch feature is not loaded: the built-in values stand in.
  }
  const minutes = (hm: string): number => parseHm(hm).h * 60 + parseHm(hm).m;
  return { from: minutes(set.quietFrom), until: minutes(set.quietUntil), apart: set.seenAfterMin };
}

/** Inside those hours now. */
function resting(ctx: Ctx, classId: string): boolean {
  const { from, until } = manners(ctx, classId);
  const p = vnParts(ctx.clock.now());
  const at = p.hh * 60 + p.mm;
  return from <= until ? at >= from && at < until : at >= from || at < until;
}
/** Inside those hours now, or a day the class is off: its teachers are reminded of nothing. */
export const teachersQuiet = (ctx: Ctx, classId: string): boolean => ctx.pack.classes.offOn(classId) || resting(ctx, classId);

/**
 * BS-8: whether he may bring up something himself with a class's teachers now. Not while they are left alone, nor soon after the
 * last message to the place where they are written to (an answer counts too, and one still waiting to go out). With nobody to
 * write to it is the management that hears of it, so only the hours hold. `fresh`: it is about what somebody has just done, so it is said
 * that many minutes after the last message, on a day off too.
 */
export function calmNow(ctx: Ctx, classId: string, fresh?: number): boolean {
  if (fresh === undefined ? teachersQuiet(ctx, classId) : resting(ctx, classId)) return false;
  const to = ctx.pack.classes.teacherGroupOf(classId);
  if (!to.ok) return true;
  const last = ctx.db
    .prepare("SELECT MAX(sent_at) AS at, SUM(state IN ('queued', 'sending')) AS waiting FROM outbox WHERE thread_id = ? AND purpose = 'message'")
    .get(to.groupId) as { at: string | null; waiting: number | null };
  return !last.waiting && (last.at === null || ctx.clock.now().getTime() - new Date(last.at).getTime() >= (fresh ?? manners(ctx, classId).apart) * 60_000);
}

/** When those hours last ended: what came to the teachers before is theirs to look at only since then. */
export function awakeSince(ctx: Ctx, classId: string): Date {
  const { from, until } = manners(ctx, classId);
  if (from === until) return new Date(0);
  const p = vnParts(ctx.clock.now());
  return vnDate(p.y, p.m, p.hh * 60 + p.mm >= until ? p.d : p.d - 1, Math.floor(until / 60), until % 60);
}

/** The class is off, or was until this night: what its teachers are to be asked for waits for their first morning back. */
export const teachersOff = (ctx: Ctx, classId: string): boolean => ctx.pack.classes.offOn(classId) || ctx.pack.classes.offOn(classId, vnDay(awakeSince(ctx, classId)));
