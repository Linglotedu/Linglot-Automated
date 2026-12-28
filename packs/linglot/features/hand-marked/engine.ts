import { isoWeekVn, vnDate, type Bi, type FeatureCtx, type IncomingEvent, type Mode } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { addDays } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { StepLedger } from "../../src/domain/steps.js";
import { nextIsoWeek } from "../../src/domain/submissions.js";
import { parseHm } from "../../src/domain/text.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import type { LinglotServices } from "../../src/services.js";
import { addressOf, tellTeachers } from "../../src/teachers.js";
import type { HandMarkedSettings } from "./settings.js";
import type { HandMarkedTurn } from "./store.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "hand-marked";

/** The fact the management reads when a student was not marked by hand in the week (Điều 7.4); its kind is `rotation-missed`. */
export const RULE = "Điều 7.4: Chưa chấm tay bài của học viên theo lượt";

const MIN = 60_000;
const FAMILY_KINDS = new Set(["private", "one_to_one"]);
const STAFF_ROLES = new Set(["admin", "bql", "chuyen_mon", "gv", "ta", "staff"]);

export const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
export const ddmmOfDate = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

/** One ledger per feature context, so the steps this run of the bot claimed are known to it until they finish. */
const ledgers = new WeakMap<object, StepLedger>();
export function ledgerOf(ctx: Ctx): StepLedger {
  let l = ledgers.get(ctx.db);
  if (!l) {
    l = new StepLedger(ctx.db, "f_hand_marked_steps", { clock: ctx.clock, log: ctx.log });
    ledgers.set(ctx.db, l);
  }
  return l;
}

/** The ledger key of a class's Monday message (and, after the feature id, its send's idempotency key). */
export const stepKey = (classId: string, week: string): string => `hand-marked:${classId}:${week}`;

/** The Vietnam instant of `hm` on `date` (yyyy-mm-dd). */
export function atTime(date: string, hm: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hm);
  return vnDate(y, m, d, h, min);
}

export const nameOf = (ctx: Ctx, studentId: string): string => ctx.pack.students.get(studentId)?.name ?? studentId;

/** "An", "An và Bình". */
export const joinNames = (names: string[]): Bi => ({ vi: names.join(" và "), en: names.join(" and ") });

/** True when the class has a planned or held lesson in the week (a break week has nobody to mark). */
function hasLessons(ctx: Ctx, classId: string, week: string): boolean {
  const monday = mondayOfIsoWeek(week);
  return ctx.pack.calendar.list(classId, atTime(monday, "00:00"), atTime(addDays(monday, 7), "00:00"), { status: ["planned", "held"] }).length > 0;
}

/** Closes the teachers' tasks of the week: the work is done, or the choice was replaced. */
function closeTasks(ctx: Ctx, classId: string, week: string, except?: string): void {
  for (const key of ctx.pack.handMarked.messageKeys(classId, week)) if (key !== except) ctx.pack.teacherTasks.done(key);
}

/**
 * Tells the class's teachers, tagging the main teacher, which students they mark by hand this week, and opens a task so the usual
 * ladder of reminders follows. A choice that changed after the first message closes the earlier task and asks again. In trial
 * mode the message is a draft and nothing is stored. Returns true when the message was handed to the outbox.
 */
function announce(ctx: Ctx, cls: ClassRecord, week: string, turns: HandMarkedTurn[], o: { first: boolean; mode: Mode }): boolean {
  const classId = cls.id;
  const old = ctx.pack.handMarked.messageKeys(classId, week);
  const key = `${FEATURE_ID}:${classId}:${week}:${old.length + 1}`;
  const names = turns.map((t) => nameOf(ctx, t.studentId));
  const many = names.length > 1;
  const who = joinNames(names);
  const data = {
    ...addressOf(ctx, ctx.pack.people.askedOf(classId)),
    classId,
    week: ddmmOfDate(mondayOfIsoWeek(week)),
    names: who,
    them: many ? { vi: "các bạn ấy", en: "them" } : { vi: "bạn ấy", en: "them" },
    each: many ? { vi: "từng bạn", en: "each of them" } : { vi: "bạn ấy", en: "them" },
  };
  const told = tellTeachers(ctx, {
    key,
    classId,
    text: ctx.templates.both(o.first ? "announce" : "changed", data),
    task: { text: { vi: `chấm tay Workbook của ${who.vi} lớp ${classId} tuần ${data.week}`, en: `mark ${who.en}'s Workbook by hand for ${classId}, week of ${data.week}` } },
  });
  if (!told.ok) {
    ctx.pack.askOperations({ key: `${FEATURE_ID}:nobody:${classId}:${week}`, feature: FEATURE_ID, classId, text: told.reason });
    return false;
  }
  if (o.mode === "shadow" || told.send.dropped) return !told.send.dropped;
  ctx.pack.handMarked.recordMessage(key, classId, week);
  ctx.pack.handMarked.announced(classId, week);
  closeTasks(ctx, classId, week, key);
  return true;
}

/**
 * Monday (setting `weekday`, `at` to `until`): the class's teachers are told who they mark by hand this week, in rotation, new
 * students first. The choice is stored (and the student's Workbook left to the teacher) only outside trial mode. After that, a
 * choice somebody changed is told again, once, at the next minute.
 */
function classStep(ctx: Ctx, cls: ClassRecord, set: HandMarkedSettings, now: Date, mode: Mode): void {
  const week = isoWeekVn(now);
  const monday = mondayOfIsoWeek(week);
  // A class that is off that day hears it on its first day back in the week.
  const day = ctx.pack.classes.firstDayOn(cls.id, addDays(monday, set.weekday - 1), addDays(monday, 6));
  if (day === undefined) return;
  const dueAt = atTime(day, set.at);
  const end = atTime(day, set.until);
  const until = end.getTime() > dueAt.getTime() ? end : new Date(dueAt.getTime() + MIN);
  if (now.getTime() < dueAt.getTime() || !hasLessons(ctx, cls.id, week)) return;
  const ledger = ledgerOf(ctx);
  const key = stepKey(cls.id, week);
  const claim = ledger.claim(key, { dueAt, until, now });
  const store = ctx.pack.handMarked;
  if (claim === "run") {
    try {
      if (ctx.pack.people.gvOf(cls.id) === undefined && !ctx.pack.classes.teacherGroupOf(cls.id).ok) {
        ledger.finish(key, "failed", "the class has no teacher to tell");
        return;
      }
      let turns = store.turnsOf(cls.id, week);
      if (turns.length === 0) {
        const picked = store.pick(cls.id, week, set.perWeek, { newDays: set.newDays });
        if (picked.length === 0) {
          ledger.finish(key, "done", "nobody to pick (no active, unpaused student)");
          return;
        }
        if (mode !== "shadow") {
          store.replace(cls.id, week, picked, "bot");
          turns = store.turnsOf(cls.id, week);
        } else turns = picked.map((studentId) => ({ classId: cls.id, isoWeek: week, studentId, setBy: "bot", setAt: now }));
      }
      announce(ctx, cls, week, turns, { first: true, mode });
      ledger.finish(key, "done");
    } catch (err) {
      ledger.finish(key, "failed", msgOf(err));
      throw err;
    }
    return;
  }
  if (claim === "not-yet" || mode === "shadow") return;
  // The Monday message is past: somebody changed the choice since.
  const fresh = store.turnsOf(cls.id, week);
  if (fresh.length === 0 || fresh.every((t) => t.announcedAt !== undefined)) return;
  announce(ctx, cls, week, fresh, { first: false, mode });
}

/** Once a minute: each active class's Monday message, and a changed choice told again. */
export function tick(ctx: Ctx): void {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  const now = ctx.clock.now();
  // Turns are for a class of several: one learner's Workbook would never be his again.
  for (const cls of ctx.pack.classes.list({ status: "active" }).filter((c) => c.kind === "group")) {
    try {
      classStep(ctx, cls, ctx.settings.get<HandMarkedSettings>(cls.id), now, mode);
    } catch (err) {
      ctx.log.error({ classId: cls.id, err: msgOf(err) }, "hand-marked step failed");
    }
  }
}

// --- done -----------------------------------------------------------------------------------------------------------------------

/** The teacher marked this student's work: the turn is done, and the task is closed once every student of the week is. */
export function markDone(ctx: Ctx, classId: string, week: string, studentId: string, by: string): boolean {
  if (!ctx.pack.handMarked.done(classId, week, studentId, by)) return false;
  if (ctx.pack.handMarked.turnsOf(classId, week).every((t) => t.doneAt !== undefined)) closeTasks(ctx, classId, week);
  return true;
}

/** The GV or TA entered the Workbook score of a student they mark by hand: the turn is done. */
export function onScore(ctx: Ctx, e: { classId: string; isoWeek: string; studentId: string; kind: string; source: string }): void {
  if (modeOf(ctx) === "off" || e.kind !== "workbook" || (e.source !== "gv" && e.source !== "ta")) return;
  markDone(ctx, e.classId, e.isoWeek, e.studentId, ctx.pack.people.gvOf(e.classId) ?? e.source);
}

/**
 * A picture or file from staff in the student's private group, in the week: the marked work, passed on. It is the turn done for
 * a student the teacher marks by hand.
 */
export function onPicture(ctx: Ctx, e: IncomingEvent): void {
  if (modeOf(ctx) === "off" || e.fromSelf === true || !e.attachments.some((a) => a.kind === "photo" || a.kind === "file")) return;
  const child = ctx.pack.families.childOf(e.threadId);
  if (!child || !FAMILY_KINDS.has(ctx.directory.group(e.threadId)?.kind ?? "")) return;
  if (!ctx.pack.people.isStaffOf(e.senderId, child.classId) && !ctx.directory.rolesOf(e.senderId).some((r) => STAFF_ROLES.has(r.role))) return;
  const week = isoWeekVn(e.at);
  markDone(ctx, child.classId, week, child.studentId, e.senderId);
}

// --- the week closed -----------------------------------------------------------------------------------------------------------

/** True when the student handed in anything on time for the week. */
function submittedFor(ctx: Ctx, classId: string, studentId: string, week: string): boolean {
  return [week, nextIsoWeek(week)].flatMap((w) => ctx.pack.submissions.forWeek(classId, w)).some((s) => s.studentId === studentId && s.forWeek === week && !s.late);
}

/**
 * The week closed with a student not marked: one fact for the management about the teacher (Điều 7.4, kind `rotation-missed`),
 * unless the student handed in nothing on time (a delay that is not the teacher's never counts).
 */
export function onWeekClosed(ctx: Ctx, e: { classId: string; isoWeek: string }): void {
  const mode = modeOf(ctx);
  if (mode === "off" || !ctx.settings.get<HandMarkedSettings>(e.classId).lapse) return;
  const gv = ctx.pack.people.gvOf(e.classId);
  if (gv === undefined) return;
  for (const t of ctx.pack.handMarked.turnsOf(e.classId, e.isoWeek)) {
    if (t.doneAt !== undefined || !submittedFor(ctx, e.classId, t.studentId, e.isoWeek)) continue;
    ctx.pack.lapses.observe({
      personId: gv,
      classId: e.classId,
      rule: RULE,
      subjectKey: `hand-marked:${e.classId}:${e.isoWeek}:${t.studentId}`,
      evidence: `Tuần ${ddmmOfDate(mondayOfIsoWeek(e.isoWeek))}: bài của ${nameOf(ctx, t.studentId)} chưa được chấm tay khi tuần khóa`,
      coveredByBot: false,
      shadow: mode === "shadow",
      kind: "rotation-missed",
    });
  }
}
