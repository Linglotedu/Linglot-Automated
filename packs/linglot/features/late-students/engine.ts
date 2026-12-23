import { foldVi, type Bi, type FeatureCtx, type IncomingEvent, type Mode } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { vnDay, type SessionRecord } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { resolveName } from "../../src/matching.js";
import { roomUrlIn } from "../../src/domain/text.js";
import type { LinglotServices } from "../../src/services.js";
import { tellTeachers } from "../../src/teachers.js";
import { bareName, parseAttendance, replyKind } from "./parse.js";
import type { LateStudentsSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "late-students";
export const NOTIFY_ACTION = "late.notify";

const MIN = 60_000;
/** A question put to a teacher group stays open for an answer this long. */
const ANSWER_WINDOW_MS = 30 * MIN;

export const modeOf = (ctx: Ctx, classId?: string): Mode => ctx.pack.modeOf(FEATURE_ID, classId);
const given = (name: string): string => name.trim().split(/\s+/u).at(-1) ?? name;
const hhmm = (d: Date): string => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);

type StudentRef = { id: string; name: string; classId: string };

type WatchRow = {
  key: string;
  class_id: string;
  student_id: string;
  session_id: string;
  group_id: string;
  name: string;
  notified_at: string;
  ends_at: string;
  state: string;
};

// --- helpers ---------------------------------------------------------------------------------------------------------------

/** The class's lesson that is on now (from `startsBeforeMin` before it starts until it ends), if any. */
function lessonNow(ctx: Ctx, classId: string, at: Date): SessionRecord | undefined {
  const set = ctx.settings.get<LateStudentsSettings>(classId);
  return ctx.pack.calendar
    .today(at)
    .find((s) => s.classId === classId && at.getTime() >= s.startAt.getTime() - set.startsBeforeMin * MIN && at.getTime() <= s.endAt.getTime());
}

function activeClass(ctx: Ctx, classId: string): ClassRecord | undefined {
  const c = ctx.pack.classes.get(classId);
  return c?.status === "active" ? c : undefined;
}

/**
 * The classes a teacher's line is about when it names none: those being taught now, narrowed to the writer's own when the writer
 * is staff of some of them; else the writer's classes that have a lesson today.
 */
function classesNamedByTime(ctx: Ctx, writerId: string, at: Date): string[] {
  const day = ctx.pack.calendar.today(at).filter((s) => activeClass(ctx, s.classId) !== undefined);
  const now = [...new Set(day.filter((s) => lessonNow(ctx, s.classId, at)?.id === s.id).map((s) => s.classId))];
  if (now.length > 0) {
    const mine = now.filter((c) => ctx.pack.people.isStaffOf(writerId, c));
    return mine.length > 0 ? mine : now;
  }
  return [...new Set(day.map((s) => s.classId))].filter((c) => ctx.pack.people.isStaffOf(writerId, c));
}

const rosterOf = (ctx: Ctx, classIds: string[]): StudentRef[] =>
  classIds.flatMap((c) => ctx.pack.students.list(c).map((s) => ({ id: s.id, name: s.name, classId: s.classId })));

/** The lesson room link of the day: the newest one a staff member posted in the class's main group today, else the class's fixed one. */
function linkFor(ctx: Ctx, cls: ClassRecord, day: string): string | undefined {
  const row = ctx.db.prepare("SELECT url FROM f_late_students_links WHERE class_id = ? AND day = ? ORDER BY at DESC, rowid DESC LIMIT 1").get(cls.id, day) as { url: string } | undefined;
  return row?.url ?? cls.zoomLink;
}

// --- telling the teachers ------------------------------------------------------------------------------------------------

/** Writes to the class's teacher group (the main teacher alone when there is none); the operations group when nobody can be written to. */
function toTeachers(ctx: Ctx, key: string, classId: string, text: Bi): void {
  const told = tellTeachers(ctx, { key: `${FEATURE_ID}:${key}`, classId, text, tag: "gv" });
  if (!told.ok) ctx.pack.askOperations({ key: `${FEATURE_ID}:${key}:ops`, feature: FEATURE_ID, text, classId });
}

/** One question per key: a name the bot is not sure of, or a missing link. `options`: the students the answer may be. */
function ask(ctx: Ctx, key: string, classId: string, kind: "which" | "unknown" | "link", text: Bi, options: string[], at: Date): void {
  const to = ctx.pack.classes.teacherGroupOf(classId);
  const added = ctx.db
    .prepare('INSERT INTO f_late_students_asks ("key", class_id, group_id, kind, options, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
    .run(key, classId, to.ok ? to.groupId : "", kind, JSON.stringify(options), at.toISOString()).changes;
  if (added === 0) return;
  toTeachers(ctx, `ask:${key}`, classId, text);
}

// --- attendance lines ----------------------------------------------------------------------------------------------------

type Outcome = Awaited<ReturnType<Ctx["pack"]["run"]>>;

/** Tells one child, once for the lesson day, in their own private group. Nothing is written when anything is not certain. */
async function notifyChild(ctx: Ctx, s: StudentRef, at: Date): Promise<void> {
  const cls = activeClass(ctx, s.classId);
  const session = cls === undefined ? undefined : lessonNow(ctx, s.classId, at);
  if (!cls || !session) return;
  const key = `${cls.id}:${session.date}:${s.id}`;
  if (ctx.db.prepare('SELECT 1 FROM f_late_students_watch WHERE "key" = ?').get(key) !== undefined) return;
  // Excused: the family already told Vinh, or the child's nudges are paused ("nghỉ dài ngày"): nobody is written to.
  const paused = ctx.pack.families.pausedUntil(s.id);
  if (paused !== undefined && paused.getTime() > at.getTime()) return;
  if (ctx.pack.attendance.excused(s.id, session.date)) return;
  // Nothing in a private group that was switched off; and the child's group must be the one confirmed group.
  const fam = ctx.pack.families.familyOf(s.id);
  if (!fam || !ctx.pack.families.isOn(s.id)) return;
  const link = linkFor(ctx, cls, session.date);
  if (link === undefined) {
    const text = ctx.templates.both("late-ask-link", { classId: cls.id, name: s.name });
    ask(ctx, `link:${cls.id}:${session.date}`, cls.id, "link", text, [], at);
    return;
  }
  const added = ctx.db
    .prepare('INSERT INTO f_late_students_watch ("key", class_id, student_id, session_id, group_id, name, notified_at, ends_at, state, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
    .run(key, cls.id, s.id, session.id, fam.threadId, s.name, at.toISOString(), session.endAt.toISOString(), "open", at.toISOString()).changes;
  if (added === 0) return;
  let out: Outcome;
  try {
    out = await ctx.pack.run({ action: NOTIFY_ACTION, args: { key, classId: cls.id, studentId: s.id, sessionId: session.id, name: s.name, link }, requester: { kind: "scheduler" }, reason: `late student ${key}` });
  } catch (err) {
    closeWatch(ctx, key, "failed", msgOf(err));
    ctx.log.error({ key, err: msgOf(err) }, "late-students: the action failed");
    return;
  }
  if (out.status !== "done" && out.status !== "awaiting_confirmation" && out.status !== "duplicate") {
    closeWatch(ctx, key, "failed", out.messageEn ?? out.status);
    ctx.log.warn({ key, status: out.status }, "late-students: the child was not told");
  }
}

function closeWatch(ctx: Ctx, key: string, state: string, note: string): boolean {
  return ctx.db.prepare("UPDATE f_late_students_watch SET state = ?, note = ?, at = ? WHERE \"key\" = ? AND state = 'open'").run(state, note, ctx.clock.now().toISOString(), key).changes > 0;
}

const openWatches = (ctx: Ctx): WatchRow[] => ctx.db.prepare("SELECT * FROM f_late_students_watch WHERE state = 'open'").all() as WatchRow[];

/** "Minh vào rồi": the named child's wait is over. Without a name, the only child still waited for in the class. */
function handleJoined(ctx: Ctx, names: string[], classIds: string[]): void {
  const open = openWatches(ctx).filter((w) => classIds.length === 0 || classIds.includes(w.class_id));
  if (names.length === 0) {
    if (classIds.length > 0 && open.length === 1) closeWatch(ctx, (open[0] as WatchRow).key, "joined", "a teacher said so");
    return;
  }
  const roster = open.map((w) => ({ id: w.key, name: w.name }));
  for (const n of names) {
    const r = resolveName(n, roster);
    if (r.ok) closeWatch(ctx, r.student.id, "joined", "a teacher said so");
  }
}

function askWhich(ctx: Ctx, e: IncomingEvent, classId: string, typed: string, options: StudentRef[]): void {
  const names = options.map((o) => o.name).join(", ");
  const text = ctx.templates.both("late-ask-which", { classId, typed, options: names });
  ask(ctx, `which:${e.msgId}:${foldVi(typed)}`, classId, "which", text, options.map((o) => o.id), e.at);
}

/** One line of attendance from a teacher, in GV LINGLOT ONLINE or in a class's teacher group (`hint`). */
const STAFF_ROLES = new Set(["gv", "ta", "bql", "admin", "owner", "staff", "chuyen_mon"]);
/** Teachers cover for each other, so any staff role (of any class) is enough; a writer with none yet is not trusted to message a child. */
const holdsStaffRole = (ctx: Ctx, id: string): boolean => ctx.directory.rolesOf(id).some((r) => STAFF_ROLES.has(r.role));

async function handleAttendance(ctx: Ctx, e: IncomingEvent, hint?: string): Promise<void> {
  const text = e.text ?? "";
  const entries = parseAttendance(text);
  const at = e.at;
  for (const entry of entries) {
    if (entry.status === "excused") continue;
    const named = hint ?? entry.classCode;
    if (named !== undefined && activeClass(ctx, named) === undefined) continue;
    const classIds = named !== undefined ? [named] : classesNamedByTime(ctx, e.senderId, at);
    if (entry.status === "joined") {
      handleJoined(ctx, entry.names, classIds);
      continue;
    }
    if (classIds.length === 0) {
      if (modeOf(ctx) !== "shadow") {
        ctx.pack.alert({
          level: "warn",
          key: `late-students-class:${e.msgId}`,
          titleVi: "Có tin điểm danh nhưng Linglot không biết lớp nào",
          detailVi: `Tin của giáo viên trong nhóm GV LINGLOT ONLINE không nêu lớp và lúc này không có lớp nào đang học của người viết, nên Linglot không nhắn học sinh nào.`,
          titleEn: "An attendance message names no class Linglot can tell",
          detailEn: "A teacher's message in GV LINGLOT ONLINE names no class and none of the writer's classes is being taught now, so Linglot wrote to no student.",
        });
      }
      continue;
    }
    const roster = rosterOf(ctx, classIds);
    for (const name of entry.names) {
      const r = resolveName(name, roster);
      if (r.ok) {
        if (hint === undefined && !holdsStaffRole(ctx, e.senderId)) {
          // Nobody confirmed this writer as staff: the teacher group decides, nothing is written to the child.
          const text = ctx.templates.both("late-ask-writer", { classId: r.student.classId, name: r.student.name });
          ask(ctx, `writer:${e.msgId}:${r.student.id}`, r.student.classId, "which", text, [r.student.id], at);
          continue;
        }
        await notifyChild(ctx, r.student, at);
        continue;
      }
      const classes = [...new Set(r.options.map((o) => o.classId))];
      if (classes.length === 1) askWhich(ctx, e, classes[0] as string, name, r.options);
      else if (classes.length === 0 && classIds.length === 1) {
        const classId = classIds[0] as string;
        ask(ctx, `unknown:${e.msgId}:${foldVi(name)}`, classId, "unknown", ctx.templates.both("late-ask-unknown", { classId, typed: name }), [], at);
      } else ctx.log.info({ classIds, name }, "late-students: a name that more than one class could own was left alone");
    }
  }
  if (entries.length === 0 && hint !== undefined) await answerQuestion(ctx, e, hint, text);
}

/** A teacher's bare name in the teacher group, answering "which Minh?" of the last open question: that child is told. */
async function answerQuestion(ctx: Ctx, e: IncomingEvent, classId: string, text: string): Promise<void> {
  const name = bareName(text);
  if (name === undefined) return;
  const row = ctx.db
    .prepare("SELECT \"key\", options FROM f_late_students_asks WHERE class_id = ? AND kind IN ('which', 'unknown') AND answered = 0 AND at >= ? ORDER BY at DESC, rowid DESC LIMIT 1")
    .get(classId, new Date(e.at.getTime() - ANSWER_WINDOW_MS).toISOString()) as { key: string; options: string } | undefined;
  if (!row) return;
  const ids = JSON.parse(row.options) as string[];
  const roster = rosterOf(ctx, [classId]).filter((s) => ids.length === 0 || ids.includes(s.id));
  const r = resolveName(name, roster);
  if (!r.ok) return;
  ctx.db.prepare('UPDATE f_late_students_asks SET answered = 1 WHERE "key" = ?').run(row.key);
  await notifyChild(ctx, r.student, e.at);
}

// --- the other groups ------------------------------------------------------------------------------------------------------

/** The child or the family answered the message in the private group: the wait ends, and a reason goes on to the teachers. */
function handleFamilyReply(ctx: Ctx, e: IncomingEvent, studentId: string, classId: string): void {
  const w = ctx.db.prepare("SELECT * FROM f_late_students_watch WHERE state = 'open' AND student_id = ? AND group_id = ? ORDER BY notified_at DESC LIMIT 1").get(studentId, e.threadId) as WatchRow | undefined;
  if (!w || e.at.getTime() < Date.parse(w.notified_at) || e.at.getTime() > Date.parse(w.ends_at)) return;
  const kind = replyKind(e.text ?? "");
  if (kind === "ack") return;
  if (kind === "joined") {
    closeWatch(ctx, w.key, "joined", "the family said the child is coming in");
    return;
  }
  if (!closeWatch(ctx, w.key, "reason", "the family gave a reason")) return;
  toTeachers(ctx, `reason:${w.key}`, classId, ctx.templates.both("late-reason", { name: w.name, classId, said: (e.text ?? "").trim() }));
}

/** A staff member's room link in the class's main group, kept for the day. */
function captureLink(ctx: Ctx, e: IncomingEvent, classId: string): void {
  const url = roomUrlIn(e.text ?? "");
  if (url === undefined || /\/rec\//iu.test(url) || !ctx.pack.people.isStaffOf(e.senderId, classId)) return;
  ctx.db.prepare('INSERT INTO f_late_students_links (msg_id, class_id, day, url, "by", at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING').run(e.msgId, classId, vnDay(e.at), url, e.senderId, e.at.toISOString());
}

/** Every group message: the attendance lines of GV LINGLOT ONLINE and of a class's teacher group, replies in private groups, links in main groups. */
export async function onMessage(ctx: Ctx, e: IncomingEvent): Promise<void> {
  if (modeOf(ctx) === "off" || e.kind !== "message" || e.threadKind !== "group" || e.fromSelf === true || !e.text) return;
  const g = ctx.directory.group(e.threadId);
  if (!g?.active || !g.confirmed) return;
  if (g.kind === "main" || g.kind === "one_to_one") {
    if (g.classId !== undefined) captureLink(ctx, e, g.classId);
  }
  if (g.kind === "private" || g.kind === "one_to_one") {
    const child = ctx.pack.families.childOf(e.threadId);
    if (child && !ctx.pack.people.isStaffOf(e.senderId, child.classId)) handleFamilyReply(ctx, e, child.studentId, child.classId);
    return;
  }
  if (g.kind !== "staff" && g.kind !== "teachers") return;
  const set = g.classId !== undefined ? ctx.settings.get<LateStudentsSettings>(g.classId) : ctx.settings.get<LateStudentsSettings>();
  if (ctx.clock.now().getTime() - e.at.getTime() > set.maxAgeMin * MIN) return;
  if (ctx.db.prepare("INSERT INTO f_late_students_seen (msg_id, at) VALUES (?, ?) ON CONFLICT DO NOTHING").run(e.msgId, e.at.toISOString()).changes === 0) return;
  if (g.kind === "teachers" && g.classId === undefined) return;
  try {
    await handleAttendance(ctx, e, g.kind === "teachers" ? g.classId : undefined);
  } catch (err) {
    ctx.log.error({ msgId: e.msgId, err: msgOf(err) }, "late-students: an attendance line failed");
  }
}

// --- the tick ----------------------------------------------------------------------------------------------------------------

/** Once a minute: a child told `silenceMin` minutes ago who neither answered nor joined goes to the teacher group; after the lesson nothing is said. */
export function tick(ctx: Ctx): void {
  if (modeOf(ctx) === "off") return;
  const now = ctx.clock.now();
  for (const w of openWatches(ctx)) {
    if (now.getTime() >= Date.parse(w.ends_at)) {
      closeWatch(ctx, w.key, "closed", "the lesson was over");
      continue;
    }
    const set = ctx.settings.get<LateStudentsSettings>(w.class_id);
    const notified = new Date(w.notified_at);
    if (now.getTime() < notified.getTime() + set.silenceMin * MIN) continue;
    if (!closeWatch(ctx, w.key, "escalated", "silent: the teacher group was told")) continue;
    toTeachers(ctx, `silence:${w.key}`, w.class_id, ctx.templates.both("late-silence", { name: w.name, classId: w.class_id, time: hhmm(notified), minutes: set.silenceMin }));
  }
}

export { given };

/** Shortly before a lesson: who asked to be away, once, in the class's teacher group. Nobody away: nothing is said. */
export function tellExcused(ctx: Ctx): void {
  if (modeOf(ctx) === "off") return;
  const now = ctx.clock.now().getTime();
  for (const s of ctx.pack.calendar.today(new Date(now))) {
    const before = ctx.settings.get<LateStudentsSettings>(s.classId).excusedBeforeMin * MIN;
    const start = s.startAt.getTime();
    if (s.status === "cancelled" || now >= start || now < start - before || activeClass(ctx, s.classId) === undefined || modeOf(ctx, s.classId) === "off") continue;
    const away = ctx.pack.students.list(s.classId).filter((x) => ctx.pack.attendance.excused(x.id, s.date));
    if (away.length === 0) continue;
    const text = ctx.templates.both("late-excused", { classId: s.classId, time: hhmm(s.startAt), count: away.length, names: away.map((x) => x.name).join(", ") });
    tellTeachers(ctx, { key: `${FEATURE_ID}:excused:${s.classId}:${s.id}`, classId: s.classId, text, tag: false, deadline: s.endAt });
  }
}
