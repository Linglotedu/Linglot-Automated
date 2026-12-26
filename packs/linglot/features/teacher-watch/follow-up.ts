import type { Bi, IncomingEvent } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import type { TeacherTask, TeacherTaskStep } from "../../src/domain/teacher-tasks.js";
import { addressOf } from "../../src/teachers.js";
import { FEATURE_ID, isQuiet, MIN, modeOf, ownTask, tell, type Ctx } from "./engine.js";
import { readHanded, talkSince } from "./handed-on.js";
import type { WatchSettings } from "./settings.js";
import { sheetComplete } from "./sheet-check.js";

/** Asks whose only answer is "seen": nobody can check the marks on the web page, or who is right about a lesson's number. */
const SEEN_IS_ENOUGH = new Set<string>(["heading", "marking"]);
const seenIsEnough = (t: TeacherTask): boolean => SEEN_IS_ENOUGH.has(ownTask(t.key)?.what ?? "");

type LadderStep = TeacherTaskStep | "again";

/**
 * The one ladder for everything asked of a teacher: no heart or reply after 1 hour, ask whether it was seen; undone 8
 * hours after the request, ask again; undone 2 hours after that, tell the operations group. A task with `every` is simply asked
 * again at that pace. `from`: when the request reached the group. Pure; the night is the caller's.
 */
export function nextStep(t: TeacherTask, from: Date, now: Date, set: Pick<WatchSettings, "seenAfterMin" | "remindAfterMin" | "escalateAfterMin">): LadderStep | undefined {
  const past = (d: Date, min: number): boolean => now.getTime() >= d.getTime() + min * MIN;
  if (t.doneAt !== undefined) return undefined;
  if (t.every !== undefined) return past(t.remindedAt ?? from, t.every) ? "again" : undefined;
  if (t.escalatedAt !== undefined) return undefined;
  if (t.remindedAt !== undefined) return past(t.remindedAt, set.escalateAfterMin) ? "escalated" : undefined;
  if (past(from, set.remindAfterMin)) return "reminded";
  return t.ackedAt === undefined && t.seenAskedAt === undefined && past(from, set.seenAfterMin) ? "seen-asked" : undefined;
}

/** Looked at again just before a follow-up, so nobody is asked for what is there by now. */
async function doneMeanwhile(ctx: Ctx, t: TeacherTask): Promise<boolean> {
  const o = ownTask(t.key);
  if (!o) return false;
  if (seenIsEnough(t)) return t.ackedAt !== undefined || t.seenAskedAt !== undefined;
  const s = ctx.pack.calendar.get(o.about);
  if (!s) return false;
  // A lesson called off after it was asked about needs nothing.
  if (s.status !== "planned" && s.status !== "held") return true;
  switch (o.what) {
    case "report":
      return ctx.pack.calendar.reportOf(s.id) !== undefined;
    case "recording":
      return s.recordingUrl !== undefined;
    case "sheet":
      return sheetComplete(ctx, s);
    default:
      return false;
  }
}

type DueStep = { task: TeacherTask; step: LadderStep; /** When he last wrote about it. */ since: Date };
type Due = { classId: string; personId?: string; tasks: DueStep[] };

/** What is due now, of every open task whichever feature opened it; what is done meanwhile is closed. */
async function dueNow(ctx: Ctx, now: Date): Promise<DueStep[]> {
  const due: DueStep[] = [];
  for (const task of ctx.pack.teacherTasks.openTasks()) {
    if (ctx.pack.classes.get(task.classId)?.status !== "active") continue;
    const set = ctx.settings.get<WatchSettings>(task.classId);
    if (isQuiet(now, set)) continue;
    const sent = ctx.pack.teacherTasks.delivery(task.key);
    if (sent.state === "waiting") continue;
    const from = (sent.state === "sent" ? sent.at : undefined) ?? task.openedAt;
    let step = nextStep(task, from, now, set);
    // A request that never reached the group: "đã nhận được tin nhắn chưa" would make no sense.
    if (step === undefined || (step === "seen-asked" && sent.state === "lost")) continue;
    try {
      if (await doneMeanwhile(ctx, task)) {
        ctx.pack.teacherTasks.done(task.key);
        continue;
      }
    } catch (err) {
      ctx.log.warn({ key: task.key, err: msgOf(err) }, "could not check whether the task is done; tried again in a minute");
      continue;
    }
    if (step === "reminded" && seenIsEnough(task)) step = "seen-asked";
    due.push({ task, step, since: new Date(Math.max(...[from, task.seenAskedAt, task.remindedAt].map((d) => d?.getTime() ?? 0))) });
  }
  return due;
}

/** Work going round among colleagues is not reminded of for ever: after the second reminder the operations group hears when it is time. */
const MAX_REMINDERS = 2;
const reminders = (ctx: Ctx, key: string): number =>
  (ctx.db.prepare("SELECT COUNT(*) AS n FROM p_linglot_teacher_task_links l JOIN outbox o ON o.id = l.outbox_id WHERE l.key = ? AND o.idempotency_key LIKE ?").get(key, `${FEATURE_ID}:remind:%`) as { n: number }).n;

/**
 * Before anybody is asked again, or the operations group told: what the class's teachers said since he last wrote about it. Work the
 * management or a colleague gave to somebody there, or somebody took on, is theirs. True when the talk was read, which takes a
 * moment. Without an answer from the model the one asked before is asked again.
 */
async function handOver(ctx: Ctx, classId: string, due: DueStep[]): Promise<boolean> {
  const talk = talkSince(ctx, classId, new Date(Math.min(...due.map((d) => d.since.getTime()))));
  if (talk === undefined) return false;
  try {
    for (const h of await readHanded(ctx.ai, { asked: due.map((d) => d.task.text.vi), people: talk.people.map((p) => p.name), said: talk.said })) {
      const [task, to] = [due[h.task]?.task, talk.people[h.to]?.id];
      if (task !== undefined && to !== undefined && to !== task.personId) ctx.pack.teacherTasks.handOver(task.key, to, reminders(ctx, task.key) < MAX_REMINDERS);
    }
  } catch (err) {
    ctx.log.warn({ classId, err: msgOf(err) }, "what the teachers said about a request could not be read; the one asked is asked again");
  }
  return true;
}

/**
 * Once a minute: the follow-ups. What is due for one teacher of a class goes in one message; a reminder stands in for "đã nhận được
 * tin nhắn chưa". Nothing from 22:30 to 07:00: what falls due then goes at 07:00. Each step is written down as it is sent, so a
 * restart repeats nothing.
 */
export async function followUp(ctx: Ctx): Promise<void> {
  if (modeOf(ctx) === "off") return;
  const now = ctx.clock.now();
  let steps = await dueNow(ctx, now);
  let read = false;
  for (const classId of new Set(steps.map((d) => d.task.classId))) {
    const ladder = steps.filter((d) => d.task.classId === classId && d.step !== "again");
    if (ladder.length > 0 && (await handOver(ctx, classId, ladder))) read = true;
  }
  if (read) steps = await dueNow(ctx, now);
  const due = new Map<string, Due>();
  for (const s of steps) {
    const { classId, personId } = s.task;
    const id = `${classId}|${personId ?? ""}`;
    const d = due.get(id) ?? { classId, ...(personId !== undefined ? { personId } : {}), tasks: [] };
    d.tasks.push(s);
    due.set(id, d);
  }
  for (const d of due.values()) {
    try {
      send(ctx, d, now);
    } catch (err) {
      ctx.log.error({ classId: d.classId, err: msgOf(err) }, "teacher follow-up failed");
    }
  }
}

function send(ctx: Ctx, d: Due, now: Date): void {
  const { teacherTasks, people } = ctx.pack;
  const of = (step: LadderStep): TeacherTask[] => d.tasks.filter((x) => x.step === step).map((x) => x.task);
  // A teacher who has left the class is not asked any more: whoever has it now is.
  const asked = d.personId === undefined || people.isStaffOf(d.personId, d.classId) ? d.personId : people.gvOf(d.classId);
  const who = addressOf(ctx, asked);
  const ask = (key: string, text: Bi, tasks: TeacherTask[], step: TeacherTaskStep): void => {
    const told = tell(ctx, { key, classId: d.classId, text, tag: asked ?? false });
    for (const t of tasks) {
      if (told.ok && told.send.id !== "") teacherTasks.sent(t.key, told.send.id);
      teacherTasks.mark(t.key, step);
    }
  };

  for (const t of of("again")) ask(`${FEATURE_ID}:again:${t.key}:${now.toISOString()}`, t.text, [t], "reminded");

  const remind = of("reminded");
  const seen = of("seen-asked");
  if (remind.length > 0) {
    const b = ctx.templates.both("watch-again", { ...who, one: remind.length === 1, many: remind.length > 1, tasks: remind.map((t) => t.text) });
    // Whoever has it by now is reminded once: the key names them.
    ask(`${FEATURE_ID}:remind:${(remind[0] as TeacherTask).key}:${asked ?? ""}`, b, remind, "reminded");
    for (const t of seen) teacherTasks.mark(t.key, "seen-asked");
  } else if (seen.length > 0) {
    ask(`${FEATURE_ID}:seen:${(seen[0] as TeacherTask).key}`, ctx.templates.both("watch-seen", who), seen, "seen-asked");
  }

  const late = of("escalated");
  if (late.length > 0) {
    const named = asked === undefined ? "" : people.nameOf(asked);
    const teacher = named === "" ? "giáo viên" : named.replace(/^(?:Cô|Thầy)(?= )/u, (x) => x.toLocaleLowerCase("vi"));
    const text = ctx.templates.both("watch-escalate", { classId: d.classId, teacher, tasks: late.map((t) => t.text) });
    ctx.pack.askOperations({ key: `${FEATURE_ID}:escalate:${(late[0] as TeacherTask).key}`, feature: FEATURE_ID, classId: d.classId, text });
    for (const t of late) teacherTasks.mark(t.key, "escalated");
  }
}

/** The classes whose teachers read this thread: the class of a confirmed teacher group, or the classes Vinh writes to this teacher alone about. */
function classesOf(ctx: Ctx, e: IncomingEvent): string[] {
  if (e.threadKind === "group") {
    const g = ctx.directory.group(e.threadId);
    return g?.active && g.kind === "teachers" && g.confirmed && g.classId !== undefined ? [g.classId] : [];
  }
  const ids = new Set(ctx.pack.teacherTasks.openTasks().filter((t) => t.personId === e.senderId).map((t) => t.classId));
  return [...ids].filter((id) => {
    const to = ctx.pack.classes.teacherGroupOf(id);
    return to.ok && to.threadKind === "user";
  });
}

/**
 * A heart, or any word, from the teacher in the class's teacher group (or to the account, when the class has no such group): what
 * was asked of them there so far is seen. Another teacher of the class counts for the message they put the heart on or quoted.
 * Seen is not done: the 8-hour reminder still comes.
 */
export function onTeacherEvent(ctx: Ctx, e: IncomingEvent): void {
  if (modeOf(ctx) === "off" || e.fromSelf === true) return;
  // Zalo reports a heart taken back as a reaction without an icon.
  if (e.kind === "reaction" && (e.reaction?.emoji ?? "") === "") return;
  const classIds = classesOf(ctx, e);
  if (classIds.length === 0) return;
  const tasks = ctx.pack.teacherTasks;
  const target = e.kind === "reaction" ? e.reaction?.targetMsgId : e.quote?.msgId;
  const seen = [...(target !== undefined ? tasks.ack(target, e.senderId) : []), ...classIds.flatMap((id) => tasks.ackAll(id, e.senderId))];
  for (const t of seen) if (seenIsEnough(t)) tasks.done(t.key);
}
