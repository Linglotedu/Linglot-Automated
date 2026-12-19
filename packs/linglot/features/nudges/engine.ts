import { isoWeekVn, vnDate, vnParts, type Bi, type FeatureCtx, type FeatureDb, type Mode } from "@linglot/core";
import { familySendAt } from "../../src/conversation/handoff.js";
import { addDays, vnDay, weekdayOf } from "../../src/domain/calendar.js";
import type { AssignmentKind } from "../../src/domain/events.js";
import { StepLedger } from "../../src/domain/steps.js";
import { nextIsoWeek, openWeekAt } from "../../src/domain/submissions.js";
import { parseHm } from "../../src/domain/text.js";
import { mondayOfIsoWeek, type Assignment } from "../../src/domain/weeks.js";
import type { LinglotServices } from "../../src/services.js";
import type { NudgesSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "nudges";
export const ROUND_ACTION = "nudges.round";

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A round missed in the last day and a half is still recorded as skipped (the morning message names it); older ones are not looked at. */
const SKIP_LOOKBACK_MS = 36 * HOUR;

export const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
export const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** One ledger per database handle, so the rounds this run of the bot claimed are known to it until they finish. */
const ledgers = new WeakMap<FeatureDb, StepLedger>();
export function ledgerOf(ctx: Ctx): StepLedger {
  let l = ledgers.get(ctx.db);
  if (!l) {
    l = new StepLedger(ctx.db, "f_nudges_steps", { clock: ctx.clock, log: ctx.log });
    ledgers.set(ctx.db, l);
  }
  return l;
}

/** The ledger key of a class's round: `nudges:<classId>:<isoWeek>-<weekday>` (the second part is the class, for the morning message). */
export const roundKey = (classId: string, isoWeek: string, weekday: number): string => `nudges:${classId}:${isoWeek}-${weekday}`;

// --- words -------------------------------------------------------------------------------------------------------------------

/** How each kind of homework is named to families and staff. */
export const KIND_NAMES: Record<AssignmentKind, Bi> = {
  workbook: { vi: "Workbook", en: "Workbook" },
  k12: { vi: "K12", en: "K12" },
  shadowing: { vi: "Shadowing", en: "Shadowing" },
  summary: { vi: "Tóm tắt", en: "Summary" },
  notebook: { vi: "Vở ghi", en: "Notebook" },
  supplementary: { vi: "bài bổ trợ", en: "supplementary work" },
  test: { vi: "bài kiểm tra", en: "test" },
};

const WEEKDAY_VI = ["", "thứ 2", "thứ 3", "thứ 4", "thứ 5", "thứ 6", "thứ 7", "chủ nhật"];
const WEEKDAY_EN = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const two = (n: number): string => String(n).padStart(2, "0");

/** "thứ 5, 24/12" / "Thursday 24/12" of an instant (Vietnam day). */
export function dayText(d: Date): Bi {
  const date = vnDay(d);
  const wd = weekdayOf(date);
  const ddmm = `${date.slice(8, 10)}/${date.slice(5, 7)}`;
  return { vi: `${WEEKDAY_VI[wd] ?? ""}, ${ddmm}`, en: `${WEEKDAY_EN[wd] ?? ""} ${ddmm}` };
}
/** hh:mm of a Vietnam instant. */
export const hhmm = (d: Date): string => `${two(vnParts(d).hh)}:${two(vnParts(d).mm)}`;
/** hh:mm dd/mm of a Vietnam instant. */
export const whenOf = (d: Date): string => `${hhmm(d)} ${two(vnParts(d).d)}/${two(vnParts(d).m)}`;
/** The given name ("Phạm Minh Hiền" → "Hiền"). */
export const givenName = (full: string): string => full.trim().split(/\s+/u).at(-1) ?? full;
export const joinBi = (items: Bi[], sep = ", "): Bi => ({ vi: items.map((x) => x.vi).join(sep), en: items.map((x) => x.en).join(sep) });

/** The Vietnam instant of `hhmm` on `date` (yyyy-mm-dd). */
export function atTime(date: string, hm: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hm);
  return vnDate(y, m, d, h, min);
}

// --- what is missing ---------------------------------------------------------------------------------------------------------

/** An assignment still open for one student: its due time is the student's extension when they have one. */
export type OpenItem = { assignment: Assignment; dueAt: Date; extended: boolean };

/** One student with open work nothing was received for. */
export type MissingWork = { studentId: string; name: string; items: OpenItem[] };

/** The ISO week before `isoWeek`. */
function previousIsoWeek(isoWeek: string): string {
  const [y, m, d] = addDays(mondayOfIsoWeek(isoWeek), -7).split("-").map(Number) as [number, number, number];
  return isoWeekVn(vnDate(y, m, d, 12));
}

/** The weeks whose assignments may still be open at `now`: last week's, this week's and, from Sunday's close, next week's. */
function weeksAround(ctx: Ctx, classId: string, now: Date): string[] {
  const week = isoWeekVn(now);
  return [...new Set([previousIsoWeek(week), week, openWeekAt(now, ctx.pack.submissions.weekTimes(classId))])];
}

/** The class's assignments of the kinds Vinh can see (setting `kinds`), not yet due at `now` for the class as a whole. */
export function openAssignments(ctx: Ctx, classId: string, now: Date, kind?: AssignmentKind): Assignment[] {
  const set = ctx.settings.get<NudgesSettings>(classId);
  return weeksAround(ctx, classId, now)
    .flatMap((w) => ctx.pack.weeks.assignments(classId, w))
    .filter((a) => set.kinds[a.kind] && (kind === undefined || a.kind === kind) && a.dueAt.getTime() > now.getTime())
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
}

/**
 * Per active student of the class, the assignments still open at `now` (the student's extension counts) that nothing was
 * received for: no submission placed on it and no score for it. `withinMs`: only those due within that time. A student who
 * sent photos not yet matched to an assignment of those weeks is left out: Vinh cannot say exactly what is missing, so he
 * says nothing rather than ask for work that may already be in.
 */
export function missingWork(ctx: Ctx, classId: string, now: Date, o: { withinMs?: number; kind?: AssignmentKind; studentId?: string } = {}): MissingWork[] {
  const set = ctx.settings.get<NudgesSettings>(classId);
  const weeks = weeksAround(ctx, classId, now);
  const all = weeks.flatMap((w) => ctx.pack.weeks.assignments(classId, w)).filter((a) => set.kinds[a.kind] && (o.kind === undefined || a.kind === o.kind));
  if (all.length === 0) return [];
  const forWeeks = new Set(all.map((a) => a.isoWeek));
  const subs = [...new Set([...weeks, ...weeks.map(nextIsoWeek)])].flatMap((w) => ctx.pack.submissions.forWeek(classId, w));
  const scores = [...forWeeks].flatMap((w) => ctx.pack.scores.forWeek(classId, w));
  const out: MissingWork[] = [];
  for (const st of ctx.pack.students.list(classId)) {
    if (o.studentId !== undefined && st.id !== o.studentId) continue;
    const mine = subs.filter((s) => s.studentId === st.id);
    if (mine.some((s) => s.assignmentId === undefined && forWeeks.has(s.forWeek))) continue;
    const items: OpenItem[] = [];
    for (const a of all) {
      const ext = ctx.pack.submissions.extensionOf(st.id, a.id);
      const dueAt = ext?.dueAt ?? a.dueAt;
      if (dueAt.getTime() <= now.getTime()) continue;
      if (o.withinMs !== undefined && dueAt.getTime() > now.getTime() + o.withinMs) continue;
      if (mine.some((s) => s.assignmentId === a.id)) continue;
      const scored = scores.some((s) => s.studentId === st.id && s.isoWeek === a.isoWeek && (s.assignmentId === a.id || (s.assignmentId === undefined && s.kind === a.kind)));
      if (scored) continue;
      items.push({ assignment: a, dueAt, extended: ext !== undefined });
    }
    if (items.length > 0) out.push({ studentId: st.id, name: st.name, items: items.sort((x, y) => x.dueAt.getTime() - y.dueAt.getTime()) });
  }
  return out;
}

/** How one open item is named: its kind (or its title when the list has two of that kind) and its due day. */
export function itemText(item: OpenItem, list: OpenItem[]): Bi {
  const a = item.assignment;
  const k = KIND_NAMES[a.kind];
  const what = list.filter((x) => x.assignment.kind === a.kind).length > 1 ? { vi: a.title, en: a.title } : k;
  const due = dayText(item.dueAt);
  return item.extended ? { vi: `${what.vi} (được gia hạn đến ${due.vi})`, en: `${what.en} (extended to ${due.en})` } : { vi: `${what.vi} (hạn ${due.vi})`, en: `${what.en} (due ${due.en})` };
}

// --- the nudges already sent -------------------------------------------------------------------------------------------------

/**
 * When the assignment was last named to the student in a nudge. A draft (shadow) counts only while the feature itself runs
 * in shadow, so a trial week never stops a real nudge.
 */
export function lastNudged(ctx: Ctx, studentId: string, assignmentId: string, shadow: boolean): Date | undefined {
  const r = ctx.db.prepare("SELECT MAX(at) AS at FROM f_nudges_sent WHERE student_id = ? AND assignment_id = ? AND (shadow = 0 OR ? = 1)").get(studentId, assignmentId, shadow ? 1 : 0) as
    | { at: string | null }
    | undefined;
  return r?.at ? new Date(r.at) : undefined;
}

/** True when the assignment was named to the student less than `repeatHours` before `at` (or a held nudge has not gone yet). */
export function nudgedRecently(ctx: Ctx, classId: string, studentId: string, assignmentId: string, at: Date, shadow: boolean): boolean {
  const last = lastNudged(ctx, studentId, assignmentId, shadow);
  if (!last) return false;
  return at.getTime() - last.getTime() < ctx.settings.get<NudgesSettings>(classId).repeatHours * HOUR;
}

export function recordNudge(ctx: Ctx, o: { studentId: string; classId: string; assignmentIds: string[]; at: Date; shadow: boolean; source: "round" | "class" | "student"; by: string }): void {
  const ins = ctx.db.prepare('INSERT INTO f_nudges_sent (student_id, assignment_id, class_id, at, shadow, source, "by") VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const id of o.assignmentIds) ins.run(o.studentId, id, o.classId, o.at.toISOString(), o.shadow ? 1 : 0, o.source, o.by);
}

/** When a send Vinh starts may reach a family: now, or the end of quiet hours. */
export const sendTimeOf = (ctx: Ctx, now: Date): Date | undefined => familySendAt(ctx, now);

/**
 * Sends one nudge to the student's confirmed family group, naming exactly the items, and records them. Returns false when
 * the student has no single confirmed family group (nothing is sent).
 */
export function sendNudge(
  ctx: Ctx,
  o: { studentId: string; name: string; classId: string; items: OpenItem[]; key: string; shadow: boolean; source: "round" | "class" | "student"; by: string },
): { ok: true; at?: Date; duplicate: boolean } | { ok: false } {
  const family = ctx.pack.families.familyOf(o.studentId);
  if (!family) return { ok: false };
  const now = ctx.clock.now();
  const at = sendTimeOf(ctx, now);
  const b = ctx.templates.both("nudge", { name: givenName(o.name), missing: joinBi(o.items.map((i) => itemText(i, o.items))) });
  const sent = ctx.send({ threadId: family.threadId, threadKind: "group", text: b.vi, textEn: b.en }, { idempotencyKey: o.key, priority: 2, ...(at ? { notBefore: at } : {}) });
  // The same key twice sends once; only a new send is recorded.
  if (!sent.duplicate) recordNudge(ctx, { studentId: o.studentId, classId: o.classId, assignmentIds: o.items.map((i) => i.assignment.id), at: at ?? now, shadow: o.shadow, source: o.source, by: o.by });
  return { ok: true, duplicate: sent.duplicate, ...(at ? { at } : {}) };
}

/** Who may be nudged now, and why the others are not: paused, nudged recently about all of it, or no confirmed family group. */
export type Selection = {
  nudge: MissingWork[];
  paused: MissingWork[];
  recent: MissingWork[];
  noGroup: MissingWork[];
};

/** Splits students with missing work: the items each may still be nudged about (not named to them within `repeatHours`). */
export function select(ctx: Ctx, classId: string, list: MissingWork[], at: Date, shadow: boolean): Selection {
  const s: Selection = { nudge: [], paused: [], recent: [], noGroup: [] };
  for (const m of list) {
    if (ctx.pack.families.pausedUntil(m.studentId) !== undefined) s.paused.push(m);
    else if (ctx.pack.families.familyOf(m.studentId) === undefined) s.noGroup.push(m);
    else {
      const items = m.items.filter((i) => !nudgedRecently(ctx, classId, m.studentId, i.assignment.id, at, shadow));
      if (items.length === 0) s.recent.push(m);
      else s.nudge.push({ ...m, items });
    }
  }
  return s;
}

// --- the rounds --------------------------------------------------------------------------------------------------------------

type Outcome = Awaited<ReturnType<Ctx["pack"]["run"]>>;

/** The window of a round in the ISO week `week`: its weekday at `at`, until `until` (never before a minute after it opens). */
export function roundWindow(week: string, r: NudgesSettings["rounds"][number]): { dueAt: Date; until: Date } {
  const day = addDays(mondayOfIsoWeek(week), r.weekday - 1);
  const dueAt = atTime(day, r.at);
  const until = atTime(day, r.until);
  return { dueAt, until: until.getTime() > dueAt.getTime() ? until : new Date(dueAt.getTime() + MIN) };
}

async function roundStep(ctx: Ctx, classId: string, set: NudgesSettings, now: Date, mode: Mode): Promise<void> {
  const ledger = ledgerOf(ctx);
  for (const week of new Set([isoWeekVn(now), isoWeekVn(new Date(now.getTime() - 7 * DAY))])) {
    for (const r of set.rounds) {
      const { dueAt, until } = roundWindow(week, r);
      if (now.getTime() < dueAt.getTime() || now.getTime() >= until.getTime() + SKIP_LOOKBACK_MS) continue;
      const key = roundKey(classId, week, r.weekday);
      if (ledger.claim(key, { dueAt, until, now }) !== "run") continue;
      try {
        const sel = select(ctx, classId, missingWork(ctx, classId, now, { withinMs: set.withinDays * DAY }), now, mode === "shadow");
        if (sel.nudge.length === 0) {
          ledger.finish(key, "done", "nobody to nudge");
          continue;
        }
        const entries = sel.nudge.map((m) => ({ studentId: m.studentId, name: m.name, assignmentIds: m.items.map((i) => i.assignment.id) }));
        const out: Outcome = await ctx.pack.run({ action: ROUND_ACTION, args: { classId, isoWeek: week, weekday: r.weekday, entries }, requester: { kind: "scheduler" }, reason: `homework nudges ${classId} ${week}` });
        if (out.status === "awaiting_confirmation" || out.status === "done" || out.status === "duplicate") ledger.finish(key, "done", out.status);
        else {
          ledger.finish(key, "failed", out.messageEn ?? out.status);
          ctx.log.warn({ key, status: out.status, message: out.messageEn }, "nudge round was not started");
        }
      } catch (err) {
        ledger.finish(key, "failed", msgOf(err));
        throw err;
      }
    }
  }
}

/**
 * Once a minute: each class's nudge rounds (Tuesday and Thursday 19:00, Saturday 17:00 by default). Each round is claimed
 * in the ledger first, so it runs once whatever the restarts, and one whose window closed is skipped, never run late.
 */
export async function tick(ctx: Ctx): Promise<void> {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  const now = ctx.clock.now();
  for (const cls of ctx.pack.classes.list({ status: "active" })) {
    try {
      await roundStep(ctx, cls.id, ctx.settings.get<NudgesSettings>(cls.id), now, mode);
    } catch (err) {
      ctx.log.error({ classId: cls.id, err: msgOf(err) }, "nudge round failed");
    }
  }
}

/** The day (yyyy-mm-dd) a class reminder counts in: the day it goes. */
export const reminderDay = (ctx: Ctx, now: Date): string => vnDay(sendTimeOf(ctx, now) ?? now);

/** The class reminder already sent (or queued) for the day, if any. A draft counts only in shadow. */
export function classReminderOf(ctx: Ctx, classId: string, day: string, shadow: boolean): { at: Date; by: string } | undefined {
  const r = ctx.db.prepare('SELECT at, "by" FROM f_nudges_class_days WHERE class_id = ? AND day = ? AND (shadow = 0 OR ? = 1) ORDER BY at LIMIT 1').get(classId, day, shadow ? 1 : 0) as
    | { at: string; by: string }
    | undefined;
  return r ? { at: new Date(r.at), by: r.by } : undefined;
}

/** Claims the day's class reminder; false when one was already sent (or queued) that day. */
export function claimClassReminder(ctx: Ctx, classId: string, day: string, shadow: boolean, by: string, at: Date): boolean {
  if (classReminderOf(ctx, classId, day, shadow)) return false;
  return ctx.db.prepare('INSERT OR IGNORE INTO f_nudges_class_days (class_id, day, shadow, "by", at) VALUES (?, ?, ?, ?, ?)').run(classId, day, shadow ? 1 : 0, by, at.toISOString()).changes > 0;
}
