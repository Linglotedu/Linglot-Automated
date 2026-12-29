import { foldVi, type Bi, type FeatureCtx, type IncomingEvent, type Mode } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { vnDay, type SessionRecord } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { resolveName } from "../../src/matching.js";
import { roomUrlIn } from "../../src/domain/text.js";
import type { LinglotServices } from "../../src/services.js";
import { awayOn, tellTeachers } from "../../src/teachers.js";
import { readAttendance, readReply } from "./read.js";
import type { LateStudentsSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "late-students";
export const NOTIFY_ACTION = "late.notify";

const MIN = 60_000;
/** A question put to a teacher group stays open for an answer this long. */
const ANSWER_WINDOW_MS = 30 * MIN;

export const modeOf = (ctx: Ctx, classId?: string): Mode => ctx.pack.modeOf(FEATURE_ID, classId);
export const given = (name: string): string => name.trim().split(/\s+/u).at(-1) ?? name;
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

/** The classes with a lesson on now. */
const classesNow = (ctx: Ctx, at: Date): string[] =>
  [...new Set(ctx.pack.calendar.today(at).filter((s) => activeClass(ctx, s.classId) !== undefined && lessonNow(ctx, s.classId, at)?.id === s.id).map((s) => s.classId))];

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
  return ctx.db.prepare("UPDATE f_late_students_watch SET state = ?, note = ?, at = ? WHERE \"key\" = ? AND state IN ('open', 'escalated')").run(state, note, ctx.clock.now().toISOString(), key).changes > 0;
}

const openWatches = (ctx: Ctx): WatchRow[] => ctx.db.prepare("SELECT * FROM f_late_students_watch WHERE state = 'open'").all() as WatchRow[];

/** "Minh vào rồi": that child's wait is over. */
function handleJoined(ctx: Ctx, name: string, classIds: string[]): void {
  const r = resolveName(name, openWatches(ctx).filter((w) => classIds.includes(w.class_id)).map((w) => ({ id: w.key, name: w.name })));
  if (r.ok) closeWatch(ctx, r.student.id, "joined", "a teacher said so");
}

function askWhich(ctx: Ctx, e: IncomingEvent, classId: string, typed: string, options: StudentRef[]): void {
  const names = options.map((o) => o.name).join(", ");
  const text = ctx.templates.both("late-ask-which", { classId, typed, options: names });
  ask(ctx, `which:${e.msgId}:${foldVi(typed)}`, classId, "which", text, options.map((o) => o.id), e.at);
}

const STAFF_ROLES = new Set(["gv", "ta", "bql", "admin", "owner", "staff", "chuyen_mon"]);
/** Teachers cover for each other, so any staff role (of any class) is enough; a writer with none yet is not trusted to message a child. */
const holdsStaffRole = (ctx: Ctx, id: string): boolean => ctx.directory.rolesOf(id).some((r) => STAFF_ROLES.has(r.role));

type OpenAsk = { key: string; options: string };

/** The last question about a name still open in the class's teacher group. */
const openAsk = (ctx: Ctx, classId: string, at: Date): OpenAsk | undefined =>
  ctx.db
    .prepare("SELECT \"key\", options FROM f_late_students_asks WHERE class_id = ? AND kind IN ('which', 'unknown') AND answered = 0 AND at >= ? ORDER BY at DESC, rowid DESC LIMIT 1")
    .get(classId, new Date(at.getTime() - ANSWER_WINDOW_MS).toISOString()) as OpenAsk | undefined;

/** A teacher's message in GV LINGLOT ONLINE or in a class's teacher group (`hint`). Read only while a lesson is on: at any other time no child is called. */
async function handleAttendance(ctx: Ctx, e: IncomingEvent, hint?: string): Promise<void> {
  const text = e.text ?? "";
  const at = e.at;
  const now = classesNow(ctx, at).filter((c) => hint === undefined || c === hint);
  if (now.length === 0) return;
  const row = hint === undefined ? undefined : openAsk(ctx, hint, at);
  const optionIds = row ? (JSON.parse(row.options) as string[]) : [];
  const mayAnswer = hint === undefined ? [] : rosterOf(ctx, [hint]).filter((s) => optionIds.length === 0 || optionIds.includes(s.id));
  const read = await readAttendance(ctx, text, {
    classes: now.map((id) => ({ id, students: rosterOf(ctx, [id]).map((s) => s.name) })),
    waiting: openWatches(ctx).filter((w) => now.includes(w.class_id)).map((w) => w.name),
    asked: row && hint !== undefined ? { classId: hint, options: optionIds.length > 0 ? mayAnswer.map((s) => s.name) : [] } : undefined,
  });
  if (!read) return;
  let answered: string | undefined;
  if (row && read.answer !== undefined) {
    const r = resolveName(read.answer, mayAnswer);
    // A message that says the child is ill or has arrived calls nobody.
    const settled = r.ok && read.entries.some((x) => x.status !== "missing" && resolveName(x.name, [r.student]).ok);
    if (r.ok && !settled) {
      answered = read.answer;
      ctx.db.prepare('UPDATE f_late_students_asks SET answered = 1 WHERE "key" = ?').run(row.key);
      await notifyChild(ctx, r.student, at);
    }
  }
  // With no class named: the writer's own lesson, else any that is on.
  const mine = now.filter((c) => ctx.pack.people.isStaffOf(e.senderId, c));
  for (const entry of read.entries) {
    if (entry.status === "excused") continue;
    const named = hint ?? entry.classId;
    const classIds = named === undefined ? (mine.length > 0 ? mine : now) : now.filter((c) => c === named);
    if (classIds.length === 0) continue;
    if (entry.status === "joined") {
      handleJoined(ctx, entry.name, classIds);
      continue;
    }
    const r = resolveName(entry.name, rosterOf(ctx, classIds));
    if (r.ok) {
      if (hint === undefined && !holdsStaffRole(ctx, e.senderId)) {
        // Nobody confirmed this writer as staff: the teacher group decides, nothing is written to the child.
        const question = ctx.templates.both("late-ask-writer", { classId: r.student.classId, name: r.student.name });
        ask(ctx, `writer:${e.msgId}:${r.student.id}`, r.student.classId, "which", question, [r.student.id], at);
        continue;
      }
      await notifyChild(ctx, r.student, at);
      continue;
    }
    // The answer to the question just asked is no new question.
    if (answered !== undefined && foldVi(answered).includes(foldVi(entry.name))) continue;
    const classes = [...new Set(r.options.map((o) => o.classId))];
    if (classes.length === 1) askWhich(ctx, e, classes[0] as string, entry.name, r.options);
    else if (classes.length === 0 && classIds.length === 1) {
      const classId = classIds[0] as string;
      ask(ctx, `unknown:${e.msgId}:${foldVi(entry.name)}`, classId, "unknown", ctx.templates.both("late-ask-unknown", { classId, typed: entry.name }), [], at);
    } else ctx.log.info({ classIds, name: entry.name }, "late-students: a name that more than one class could own was left alone");
  }
}

// --- the other groups ------------------------------------------------------------------------------------------------------

/**
 * The child or the family answered the message in the private group: the wait ends, and a reason goes on to the teachers. Once these
 * were told that nobody answers, any answer goes on to them.
 */
async function handleFamilyReply(ctx: Ctx, e: IncomingEvent, studentId: string, classId: string): Promise<void> {
  const find = (): WatchRow | undefined =>
    ctx.db.prepare("SELECT * FROM f_late_students_watch WHERE state IN ('open', 'escalated') AND student_id = ? AND group_id = ? ORDER BY notified_at DESC LIMIT 1").get(studentId, e.threadId) as WatchRow | undefined;
  const w = find();
  if (!w || e.at.getTime() < Date.parse(w.notified_at) || e.at.getTime() > Date.parse(w.ends_at)) return;
  const kind = await readReply(ctx, e.text ?? "");
  if (kind === "noted") return;
  const told = find()?.state === "escalated";
  const closed = kind === "coming" ? closeWatch(ctx, w.key, "joined", "the family said the child is coming in") : closeWatch(ctx, w.key, "reason", "the family gave a reason");
  if (!closed || (kind === "coming" && !told)) return;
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
    if (child && !ctx.pack.people.isStaffOf(e.senderId, child.classId)) await handleFamilyReply(ctx, e, child.studentId, child.classId);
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

/**
 * Shortly before a lesson: who asked to be away, once, in the class's teacher group. Nobody away: nothing is said; nor where the teacher is
 * reminded of the lesson at that time (BS-11), which names them too. That one goes first: hence the minute.
 */
export function tellExcused(ctx: Ctx): void {
  if (modeOf(ctx) === "off") return;
  const now = ctx.clock.now().getTime();
  const reminded = ctx.db.prepare("SELECT 1 FROM outbox WHERE idempotency_key IN (?, ?) AND state IN ('queued', 'sending', 'sent', 'sent_unrecorded')");
  for (const s of ctx.pack.calendar.today(new Date(now))) {
    const before = ctx.settings.get<LateStudentsSettings>(s.classId).excusedBeforeMin * MIN;
    const start = s.startAt.getTime();
    if (s.status === "cancelled" || now >= start || now < start - before + MIN || activeClass(ctx, s.classId) === undefined || modeOf(ctx, s.classId) === "off") continue;
    const away = awayOn(ctx, s.classId, s.date);
    const key = `teacher-watch:before-lesson:${s.classId}:${s.id}`;
    if (away.length === 0 || reminded.get(key, `${key}#1`) !== undefined) continue;
    const text = ctx.templates.both("late-excused", { classId: s.classId, time: hhmm(s.startAt), count: away.length, names: away.join(", ") });
    tellTeachers(ctx, { key: `${FEATURE_ID}:excused:${s.classId}:${s.id}`, classId: s.classId, text, tag: false, deadline: s.endAt });
  }
}
