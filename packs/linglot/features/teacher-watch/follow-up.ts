import { foldVi, inOne, type Bi, type IncomingEvent } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import type { TeacherTask, TeacherTaskStep } from "../../src/domain/teacher-tasks.js";
import { addressOf, teachersQuiet } from "../../src/teachers.js";
import { FEATURE_ID, MIN, modeOf, ownTask, tell, type Ctx } from "./engine.js";
import type { WatchSettings } from "./settings.js";
import { sheetComplete } from "./sheet-check.js";

/** Asks whose only answer is "seen": nobody can check the marks on the web page, who is right about a lesson's number, or a welcome said in a chat of their own. */
const SEEN_IS_ENOUGH = new Set<string>(["heading", "marking", "newcomer"]);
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

/**
 * Whom the management tagged first in the class's teacher group after the request, and when: that is how they give the work to a colleague
 * ("@Lan gửi lại cho HS nhé"). Undefined when it was the one asked. Taken from the tag, not from the words, so the one asked stays in the
 * reminder: a tag about something else only puts one more name in it.
 */
function givenTo(ctx: Ctx, t: TeacherTask, from: Date): { id: string; at: Date } | undefined {
  const to = ctx.pack.classes.teacherGroupOf(t.classId);
  if (!to.ok || to.threadKind !== "group") return undefined;
  const people = ctx.pack.people.membersOf(to.groupId).map((p) => ({ id: p.id, tag: `@${foldVi(p.name.trim())}` })).filter((p) => p.tag !== "@");
  const said = ctx.db
    .prepare("SELECT sender_id AS by, text, at FROM messages WHERE thread_id = ? AND direction = 'in' AND kind = 'message' AND text LIKE '%@%' AND at > ? ORDER BY at, id")
    .all(to.groupId, from.toISOString()) as { by: string; text: string; at: string }[];
  for (const s of said.filter((x) => ctx.directory.hasRole(x.by, "bql") || ctx.directory.hasRole(x.by, "admin"))) {
    const line = foldVi(s.text);
    // The first tag of the line; of names that begin alike the longer.
    const first = people.filter((p) => p.id !== s.by && line.includes(p.tag)).sort((x, y) => line.indexOf(x.tag) - line.indexOf(y.tag) || y.tag.length - x.tag.length)[0];
    if (first !== undefined) return first.id === t.personId ? undefined : { id: first.id, at: new Date(s.at) };
  }
  return undefined;
}

type Due = { classId: string; personId?: string; colleague?: string; tasks: { task: TeacherTask; step: LadderStep }[] };

/**
 * Once a minute: the follow-ups of every open task, whichever feature opened it. What is due for one teacher of a class goes in
 * one message; a reminder stands in for "đã nhận được tin nhắn chưa". Nothing from 22:30 to 07:00, nor on a day the class is off:
 * what falls due then goes at 07:00. Each step is written down as it is sent, so a restart repeats nothing. Never on the heels of
 * another message about their work (BS-8): whether it was seen is asked once for everything, an hour after the last of it;
 * whatever is asked again keeps half an hour's distance, and what has its own pace goes before the rest.
 */
export async function followUp(ctx: Ctx): Promise<void> {
  if (modeOf(ctx) === "off") return;
  const now = ctx.clock.now();
  const due = new Map<string, Due>();
  for (const task of ctx.pack.teacherTasks.openTasks()) {
    if (ctx.pack.classes.get(task.classId)?.status !== "active") continue;
    const set = ctx.settings.get<WatchSettings>(task.classId);
    if (teachersQuiet(ctx, task.classId)) continue;
    const sent = ctx.pack.teacherTasks.delivery(task.key);
    if (sent.state === "waiting") continue;
    const from = (sent.state === "sent" ? sent.at : undefined) ?? task.openedAt;
    let step = nextStep(task, from, now, set);
    // A request that never reached the group: "đã nhận được tin nhắn chưa" would make no sense.
    if (step === undefined || (step === "seen-asked" && sent.state === "lost")) continue;
    const apart = step === "escalated" ? 0 : step === "seen-asked" ? set.seenAfterMin : set.seenAfterMin / 2;
    if (now.getTime() - (ctx.pack.teacherTasks.lastAsked(task.classId)?.getTime() ?? 0) < apart * MIN) continue;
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
    const given = step === "again" ? undefined : givenTo(ctx, task, from);
    if (given !== undefined && step === "seen-asked") {
      // That was an answer: nobody is asked whether the message was seen.
      ctx.pack.teacherTasks.mark(task.key, "seen-asked");
      continue;
    }
    // Given away after the reminder: whoever has it now is reminded once before the operations group hears of it.
    if (given !== undefined && step === "escalated" && given.at.getTime() > (task.remindedAt?.getTime() ?? 0)) step = "reminded";
    const id = `${task.classId}|${task.personId ?? ""}|${given?.id ?? ""}`;
    const d = due.get(id) ?? { classId: task.classId, ...(task.personId !== undefined ? { personId: task.personId } : {}), ...(given !== undefined ? { colleague: given.id } : {}), tasks: [] };
    d.tasks.push({ task, step });
    due.set(id, d);
  }
  const paced = new Set([...due.values()].filter((d) => d.tasks.some((x) => x.step === "again")).map((d) => d.classId));
  for (const d of due.values()) {
    if (paced.has(d.classId)) d.tasks = d.tasks.filter((x) => x.step === "again" || x.step === "escalated");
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
  // Asked of the main teacher, or of somebody who has left the class: whoever is asked for its work now is.
  const theirs = d.personId === undefined || (d.personId !== people.gvOf(d.classId) && people.isStaffOf(d.personId, d.classId));
  const asked = theirs ? d.personId : people.askedOf(d.classId);
  const colleague = d.colleague === asked ? undefined : d.colleague;
  const who = colleague !== undefined && asked !== undefined ? { teacher: "Thầy cô", addr: { vi: "thầy cô", en: "you" }, Addr: { vi: "Thầy cô", en: "you" } } : addressOf(ctx, colleague ?? asked);
  const ask = (key: string, text: Bi, tasks: TeacherTask[], step: TeacherTaskStep): void => {
    const told = tell(ctx, { key, classId: d.classId, text, tag: asked ?? false, ...(colleague !== undefined ? { colleague } : {}) });
    for (const t of tasks) {
      if (told.ok && told.send.id !== "") teacherTasks.sent(t.key, told.send.id);
      teacherTasks.mark(t.key, step);
    }
  };

  for (const t of of("again")) ask(`${FEATURE_ID}:again:${t.key}:${now.toISOString()}`, t.text, [t], "reminded");

  const remind = of("reminded");
  const seen = of("seen-asked");
  if (remind.length > 0) {
    const tasks = inOne(remind.map((t) => t.text));
    const b = ctx.templates.both("watch-again", { ...who, one: tasks.length === 1, many: tasks.length > 1, tasks });
    ask(`${FEATURE_ID}:remind:${(remind[0] as TeacherTask).key}${colleague === undefined ? "" : `:${colleague}`}`, b, remind, "reminded");
    for (const t of seen) teacherTasks.mark(t.key, "seen-asked");
  } else if (seen.length > 0) {
    ask(`${FEATURE_ID}:seen:${(seen[0] as TeacherTask).key}`, ctx.templates.both("watch-seen", { ...who, about: seenAbout(seen.map((t) => t.text)) }), seen, "seen-asked");
  }

  const late = of("escalated");
  if (late.length > 0) {
    const names = [colleague, asked].map((id) => people.nameOf(id ?? "").replace(/^(?:Cô|Thầy)(?= )/u, (x) => x.toLocaleLowerCase("vi"))).filter((n) => n !== "");
    const text = ctx.templates.both("watch-escalate", { classId: d.classId, teacher: names.length === 0 ? "giáo viên" : names.join(" và "), twice: colleague === undefined, tasks: inOne(late.map((t) => t.text)) });
    ctx.pack.askOperations({ key: `${FEATURE_ID}:escalate:${(late[0] as TeacherTask).key}`, feature: FEATURE_ID, classId: d.classId, text });
    for (const t of late) teacherTasks.mark(t.key, "escalated");
  }
}

/** What the message was about, so that the question can be answered; nothing when it was about several things. */
function seenAbout(tasks: Bi[]): Bi {
  const [one, ...more] = inOne(tasks);
  return one === undefined || more.length > 0 || one.vi.length > 200 ? { vi: "", en: "" } : { vi: ` (nhờ ${one.vi})`, en: ` (about: ${one.en})` };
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
  const { teacherTasks: tasks, people } = ctx.pack;
  const target = e.kind === "reaction" ? e.reaction?.targetMsgId : e.quote?.msgId;
  const seen = [...(target !== undefined ? tasks.ack(target, e.senderId) : []), ...classIds.flatMap((id) => tasks.ackAll(id, e.senderId, e.senderId === people.askedOf(id) ? people.gvOf(id) : undefined))];
  for (const t of seen) if (seenIsEnough(t)) tasks.done(t.key);
  // Who stays is said in words: a heart is no answer to it.
  if (e.kind !== "message") return;
  const theirs = (t: TeacherTask): boolean => [t.personId, people.gvOf(t.classId), people.askedOf(t.classId)].includes(e.senderId);
  for (const t of tasks.openTasks()) if (ownTask(t.key)?.what === "who-stays" && classIds.includes(t.classId) && theirs(t)) tasks.done(t.key);
}
