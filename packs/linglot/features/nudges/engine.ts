import { fillPersona, isoWeekVn, personaOf, vnDate, vnParts, type Bi, type FeatureCtx, type FeatureDb, type Mode } from "@linglot/core";
import { givenName, listBi, msgOf } from "../../src/common.js";
import { familySendAt } from "../../src/conversation/handoff.js";
import { addDays, vnDay, weekdayOf } from "../../src/domain/calendar.js";
import type { AssignmentKind, LinglotEvents } from "../../src/domain/events.js";
import { StepLedger } from "../../src/domain/steps.js";
import { missingFor, openWeekAt, sawWeek, SITE_KINDS, weekClosesAt, type Missing, type MissingItem } from "../../src/domain/submissions.js";
import { readStats } from "../../src/stats.js";
import { parseHm } from "../../src/domain/text.js";
import { mondayOfIsoWeek, workName } from "../../src/domain/weeks.js";
import type { LinglotServices } from "../../src/services.js";
import type { NudgesSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "nudges";
export const STEP_ACTION = "nudges.step";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A message missed in the last day and a half is still recorded as skipped; older ones are not looked at. */
const SKIP_LOOKBACK_MS = 36 * HOUR;
const SATURDAY = 6;
const SUNDAY = 7;
/** When a child excused for a good reason is reminded, on Saturday (Families.excusedUntil). */
const EXCUSED_AT = "19:30";

export const modeOf = (ctx: Ctx, classId?: string): Mode => ctx.pack.modeOf(FEATURE_ID, classId);
/** One ledger per database handle, so the steps this run of the bot claimed are known to it until they finish. */
const ledgers = new WeakMap<FeatureDb, StepLedger>();
export function ledgerOf(ctx: Ctx): StepLedger {
  let l = ledgers.get(ctx.db);
  if (!l) {
    l = new StepLedger(ctx.db, "f_nudges_steps", { clock: ctx.clock, log: ctx.log });
    ledgers.set(ctx.db, l);
  }
  return l;
}

/** The messages Vinh starts himself. */
export const STEPS = ["daily", "again", "friday", "saturday", "sunday", "saturday-class", "excused"] as const;
export type Step = (typeof STEPS)[number];

/** The ledger key of a class's step: `nudges:<classId>:<date>:<step>` (the second part is the class). */
export const stepKey = (classId: string, date: string, step: Step): string => `nudges:${classId}:${date}:${step}`;

// --- words -------------------------------------------------------------------------------------------------------------------

/** How each kind of homework is named to families and staff. */
export const KIND_NAMES: Record<AssignmentKind, Bi> = {
  workbook: { vi: "Workbook", en: "Workbook" },
  k12: { vi: "TAK12", en: "TAK12" },
  shadowing: { vi: "Shadowing", en: "Shadowing" },
  summary: { vi: "bài viết", en: "the writing" },
  notebook: { vi: "vở ghi", en: "the notebook" },
  workbook_fix: { vi: "vở chữa Workbook", en: "the Workbook corrections" },
  writing_fix: { vi: "vở chữa bài viết", en: "the writing corrections" },
  supplementary: { vi: "bài bổ trợ", en: "the supplementary work" },
  test: { vi: "bài kiểm tra", en: "the test" },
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
export const joinBi = (items: Bi[], sep = ", "): Bi => ({ vi: items.map((x) => x.vi).join(sep), en: items.map((x) => x.en).join(sep) });

/** The Vietnam instant of `hhmm` on `date` (yyyy-mm-dd). */
export function atTime(date: string, hm: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hm);
  return vnDate(y, m, d, h, min);
}

/** The corrected work a child copies is last week's when its book is due early in the week; without that word families asked which week was meant. */
const ofLastWeek = (i: MissingItem): boolean => (i.assignment.kind === "workbook_fix" || i.assignment.kind === "writing_fix") && weekdayOf(vnDay(i.dueAt)) <= 3;

/** A piece of work by its name, or by its title when the list holds two of that kind. */
function nameOf(i: MissingItem, list: MissingItem[]): Bi {
  const a = i.assignment;
  if (list.filter((x) => x.assignment.kind === a.kind).length > 1) return { vi: a.title, en: a.title };
  const [vi, en] = [workName(a, KIND_NAMES[a.kind].vi), KIND_NAMES[a.kind].en];
  return ofLastWeek(i) ? { vi: `${vi} tuần trước`, en: `${en} of last week` } : { vi, en };
}
const namesOf = (list: MissingItem[]): Bi => listBi(list.map((i) => nameOf(i, list)));
/** Where the work is handed in: a photo into the child's group, or the Workbook on the homework site where the family knows of it: their link was sent, or the class was told. */
function placeOf(ctx: Ctx, set: NudgesSettings, threadId: string, list: readonly MissingItem[]): { here: boolean; site: boolean; both: boolean; host: string } {
  const told = list.some((i) => i.assignment.site !== undefined) && (set.nameSite || ctx.pack.site.sentTo(threadId));
  const there = (i: MissingItem): boolean => told && i.assignment.site !== undefined;
  const [site, here] = [list.some(there), list.some((i) => !there(i))];
  return { here: here && !site, site: site && !here, both: site && here, host: ctx.pack.site.host() };
}

/** The same with its due day, for a reminder a teacher asked for. */
function itemText(i: MissingItem, list: MissingItem[]): Bi {
  const what = nameOf(i, list);
  const due = dayText(i.dueAt);
  return i.extended ? { vi: `${what.vi} (được gia hạn đến ${due.vi})`, en: `${what.en} (extended to ${due.en})` } : { vi: `${what.vi} (hạn ${due.vi})`, en: `${what.en} (due ${due.en})` };
}

/** Words for the child: he is "thầy" whoever of the family reads along. */
function toChild(ctx: Ctx, template: string, data: Record<string, unknown>): { text: string; textEn: string } {
  const persona = personaOf(ctx.pack.settings);
  const b = ctx.templates.both(template, data);
  return { text: fillPersona(b.vi, persona, "vi", "student"), textEn: fillPersona(b.en, persona, "en", "student") };
}

// --- who may be written to ---------------------------------------------------------------------------------------------------

/**
 * The child's one confirmed private group, when he may write there: the family is not switched off (in trial mode any
 * confirmed group: a draft goes nowhere), and the child is not left alone for now (sick, or a teacher asked).
 */
export function reachable(ctx: Ctx, studentId: string, shadow: boolean, o: { evenPaused?: boolean } = {}): string | undefined {
  const family = ctx.pack.families.familyOf(studentId);
  if (!family || (!shadow && !ctx.pack.families.isOn(studentId))) return undefined;
  if (o.evenPaused !== true && ctx.pack.families.pausedUntil(studentId) !== undefined) return undefined;
  return family.threadId;
}

/** Work on the homework site is only missing as long as the site answers. */
const chased = (ctx: Ctx, set: NudgesSettings) => (i: MissingItem): boolean => set.kinds[i.assignment.kind] && (i.assignment.site === undefined || ctx.pack.site.fresh());

/** A photo not looked at yet, or one of today nobody could place, may be the very page asked for: that child is left alone for a day. */
const hasUnplaced = (ctx: Ctx, classId: string, week: string, studentId: string, now: Date): boolean =>
  ctx.pack.submissions.unseen(studentId) || ctx.pack.submissions.forWeek(classId, week).some((s) => s.studentId === studentId && s.assignmentId === undefined && now.getTime() - s.receivedAt.getTime() < DAY);

/** The work of last week a teacher gave this child more time for, still running. */
function extendedFromLastWeek(ctx: Ctx, classId: string, studentId: string, now: Date): MissingItem[] {
  const last = isoWeekVn(new Date(now.getTime() - 7 * DAY));
  return (missingFor(ctx.pack, classId, last, now, { studentId })[0]?.items ?? []).filter((i) => i.extended && i.dueAt.getTime() > now.getTime());
}

/** One reminder a day for each child, whoever had it sent (the management, 25/12): the groups that got one that day, and when. */
export function remindedOn(ctx: Ctx, day: string, shadow: boolean): Map<string, Date> {
  const rows = ctx.db
    .prepare("SELECT thread_id AS id, MAX(created_at) AS at FROM outbox WHERE feature = ? AND purpose = 'message' AND created_at >= ? AND state IN ('queued', 'sending', 'sent', 'sent_unrecorded', ?) GROUP BY thread_id")
    .all(FEATURE_ID, atTime(day, "00:00").toISOString(), shadow ? "draft" : "sent") as { id: string; at: string }[];
  return new Map(rows.map((r) => [r.id, new Date(r.at)]));
}
/** The steps that say what the day's one reminder says; the others are for a child who heard nothing yet, or about new work. */
const DAYS_REMINDER: readonly Step[] = ["daily", "friday", "saturday", "sunday"];

// --- what each step says -----------------------------------------------------------------------------------------------------

export type Message = { studentId: string; name: string; threadId: string; text: string; textEn: string };

/** What a step would send at `now`, read from the current plan and what has come in: one message per child, none for a child with nothing to hear. */
export function messagesOf(ctx: Ctx, step: Step, classId: string, now: Date, shadow: boolean): Message[] {
  const set = ctx.settings.get<NudgesSettings>(classId);
  const week = isoWeekVn(now);
  const today = vnDay(now);
  const work = ctx.pack.weeks.assignments(classId, week).filter((a) => set.kinds[a.kind]);
  const missing = new Map(missingFor(ctx.pack, classId, week, now).map((m) => [m.studentId, m.items.filter(chased(ctx, set))]));
  const at = ctx.pack.submissions.weekTimes(classId).weekClosesAt;
  const closes: Bi = { vi: at.replace(/:00$/u, "h").replace(":", "h"), en: at };
  const out: Message[] = [];
  /** One message a day: did that step of today go already? */
  const ran = (other: Step): boolean => (ctx.db.prepare("SELECT state FROM f_nudges_steps WHERE \"key\" = ?").get(stepKey(classId, today, other)) as { state: string } | undefined)?.state === "done";
  const reminded = DAYS_REMINDER.includes(step) ? remindedOn(ctx, today, shadow) : new Map<string, Date>();
  const excused = step === "excused" ? ctx.pack.families.excusedTo(atTime(today, EXCUSED_AT)) : new Set<string>();
  for (const st of ctx.pack.students.list(classId)) {
    const threadId = reachable(ctx, st.id, shadow);
    if (threadId === undefined || reminded.has(threadId)) continue;
    const say = (template: string, data: Record<string, unknown>): void => void out.push({ studentId: st.id, name: st.name, threadId, ...toChild(ctx, template, { name: givenName(st.name), ...data }) });
    if (step === "saturday") {
      // A week without homework (a break) has nothing to finish.
      if (work.length > 0) say("saturday", {});
      continue;
    }
    if (step === "saturday-class") {
      const due = new Set(work.filter(ofSaturdayClass).map((a) => a.id));
      const left = (missingFor(ctx.pack, classId, week, now, { upcoming: true, studentId: st.id })[0]?.items ?? []).filter(chased(ctx, set));
      if (left.some((i) => due.has(i.assignment.id))) say("saturday-class", { closes });
      continue;
    }
    if (hasUnplaced(ctx, classId, week, st.id, now)) continue;
    // A class he took on, or a group he came into, in the middle of the week: he does not know what came before, so on Friday and Sunday he only asks.
    const seen = sawWeek(ctx.pack, classId, week, st.id);
    if (!seen && step !== "friday" && step !== "sunday") continue;
    const items = [...extendedFromLastWeek(ctx, classId, st.id, now).filter(chased(ctx, set)), ...(missing.get(st.id) ?? [])];
    const site = items.filter((i) => SITE_KINDS.includes(i.assignment.kind) && vnDay(i.dueAt) === today);
    // All that is missing up to today, once: no questions, nothing else (the management, 23/12).
    const owed = items.filter((i) => vnDay(i.dueAt) <= today);
    if (step === "daily" || step === "excused") {
      if (step === "daily" && ran("friday")) continue;
      if (owed.length > 0 && (step === "daily" || excused.has(st.id))) say("daily", { missing: namesOf(owed), ...placeOf(ctx, set, threadId, owed) });
    } else if (step === "friday" && seen && owed.length > 0 && ran("daily")) {
      // The day's message named it already.
    } else if (step === "again") {
      if (site.length > 0) say("again", { site: namesOf(site) });
    } else if (items.length > 0) say(step, { missing: namesOf(items), closes, seen, unseen: !seen });
  }
  return out;
}

/** The Workbook of a lesson on Saturday evening is due on Sunday. */
const ofSaturdayClass = (a: { kind: AssignmentKind; dueAt: Date }): boolean => a.kind === "workbook" && weekdayOf(vnDay(a.dueAt)) === SUNDAY;

// --- the steps ---------------------------------------------------------------------------------------------------------------

type Outcome = Awaited<ReturnType<Ctx["pack"]["run"]>>;
type Window = { step: Step; date: string; dueAt: Date; until: Date };

/** The timed steps of an ISO week. */
function windowsOf(set: NudgesSettings, week: string): Window[] {
  const monday = mondayOfIsoWeek(week);
  const on = (step: Step, weekday: number, w: { at: string; until: string }): Window[] => {
    const date = addDays(monday, weekday - 1);
    const dueAt = atTime(date, w.at);
    const until = atTime(date, w.until);
    return until.getTime() > dueAt.getTime() ? [{ step, date, dueAt, until }] : [];
  };
  return [
    ...set.daily.weekdays.flatMap((d) => on("daily", d, set.daily)),
    ...set.again.weekdays.flatMap((d) => on("again", d, set.again)),
    ...on("friday", 5, set.friday),
    ...on("saturday", SATURDAY, set.saturday),
    ...on("excused", SATURDAY, { at: EXCUSED_AT, until: "21:00" }),
    ...on("sunday", SUNDAY, set.sunday),
  ];
}

/** Claims the step and starts it. Claimed first, so it runs once whatever the restarts; one whose window closed is skipped, never run late. */
async function runStep(ctx: Ctx, classId: string, w: Window): Promise<void> {
  const ledger = ledgerOf(ctx);
  const now = ctx.clock.now();
  const key = stepKey(classId, w.date, w.step);
  if (ledger.claim(key, { dueAt: w.dueAt, until: w.until, now }) !== "run") return;
  // On a day off the families are left alone, and nothing of it is caught up later.
  if (ctx.pack.classes.offOn(classId, w.date)) {
    ledger.finish(key, "done", "the class is off");
    return;
  }
  try {
    const due = (): Message[] => messagesOf(ctx, w.step, classId, now, modeOf(ctx) === "shadow");
    await ctx.pack.site.refresh();
    // Nobody is asked for what a teacher wrote in the class's file meanwhile.
    if (due().length > 0) await readStats(ctx, classId, isoWeekVn(now));
    const list = due();
    if (list.length === 0) {
      ledger.finish(key, "done", "nobody to write to");
      return;
    }
    const out: Outcome = await ctx.pack.run({
      action: STEP_ACTION,
      args: { classId, step: w.step, date: w.date, until: w.until.toISOString(), students: list.map((m) => ({ id: m.studentId, name: m.name })) },
      requester: { kind: "scheduler" },
      reason: `homework ${w.step} ${classId} ${w.date}`,
    });
    if (out.status === "awaiting_confirmation" || out.status === "done" || out.status === "duplicate") ledger.finish(key, "done", out.status);
    else {
      ledger.finish(key, "failed", out.messageEn ?? out.status);
      ctx.log.warn({ key, status: out.status, message: out.messageEn }, "homework messages were not started");
    }
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

/** Once a minute: the messages due now, class by class, read from the plan as it stands. */
export async function tick(ctx: Ctx): Promise<void> {
  if (modeOf(ctx) === "off") return;
  const now = ctx.clock.now();
  try {
    releaseHeld(ctx, now);
  } catch (err) {
    ctx.log.error({ err: msgOf(err) }, "held reminders were not released");
  }
  const weeks = new Set([isoWeekVn(now), isoWeekVn(new Date(now.getTime() - 2 * DAY))]);
  for (const cls of ctx.pack.classes.list({ status: "active" })) {
    const set = ctx.settings.get<NudgesSettings>(cls.id);
    for (const w of [...weeks].flatMap((x) => windowsOf(set, x))) {
      if (now.getTime() < w.dueAt.getTime() || now.getTime() >= w.until.getTime() + SKIP_LOOKBACK_MS) continue;
      try {
        await runStep(ctx, cls.id, w);
      } catch (err) {
        ctx.log.error({ classId: cls.id, step: w.step, err: msgOf(err) }, "homework step failed");
      }
    }
  }
}

/** The Friday table of a class is out: each child's list goes now instead of at the latest time. */
export async function onStatsFriday(ctx: Ctx, e: LinglotEvents["stats.friday"]): Promise<void> {
  if (modeOf(ctx) === "off" || ctx.pack.classes.get(e.classId)?.status !== "active") return;
  const now = ctx.clock.now();
  const w = windowsOf(ctx.settings.get<NudgesSettings>(e.classId), e.isoWeek).find((x) => x.step === "friday");
  if (!w || w.date !== vnDay(now) || now.getTime() >= w.until.getTime()) return;
  await runStep(ctx, e.classId, { ...w, dueAt: new Date(Math.min(w.dueAt.getTime(), now.getTime())) });
}

/**
 * The homework of a lesson on Saturday evening was given (its report is in) and the plan has a Workbook due on Sunday: every
 * child of the class is told at once, until Sunday noon. Called for the report and for a Workbook added to the plan later;
 * whichever comes last finds both.
 */
export async function onSaturdayLesson(ctx: Ctx, classId: string): Promise<void> {
  if (modeOf(ctx) === "off" || ctx.pack.classes.get(classId)?.status !== "active") return;
  const now = ctx.clock.now();
  const set = ctx.settings.get<NudgesSettings>(classId);
  const week = isoWeekVn(now);
  const date = addDays(mondayOfIsoWeek(week), SATURDAY - 1);
  const from = atTime(date, set.saturdayClassFrom);
  const until = atTime(addDays(date, 1), "12:00");
  if (now.getTime() < from.getTime() || now.getTime() >= until.getTime()) return;
  const taught = ctx.pack.calendar.list(classId, from, atTime(addDays(date, 1), "00:00")).some((s) => s.date === date && ctx.pack.calendar.reportOf(s.id) !== undefined);
  if (!taught || !set.kinds.workbook || !ctx.pack.weeks.assignments(classId, week).some(ofSaturdayClass)) return;
  await runStep(ctx, classId, { step: "saturday-class", date, dueAt: now, until });
}

// --- a reminder a person asked for -------------------------------------------------------------------------------------------

/** Everything of the open week nothing was received for, also what is not due yet. */
export function openMissing(ctx: Ctx, classId: string, now: Date, o: { kind?: AssignmentKind; studentId?: string } = {}): Missing[] {
  const set = ctx.settings.get<NudgesSettings>(classId);
  const week = openWeekAt(now, ctx.pack.submissions.weekTimes(classId));
  return missingFor(ctx.pack, classId, week, now, { upcoming: true, ...(o.studentId !== undefined ? { studentId: o.studentId } : {}) }).flatMap((m) => {
    const items = m.items.filter((i) => chased(ctx, set)(i) && (o.kind === undefined || i.assignment.kind === o.kind));
    return items.length > 0 && !hasUnplaced(ctx, classId, week, m.studentId, now) ? [{ ...m, items }] : [];
  });
}

/** Students with missing work, split by whether they can be written to now. */
type Selection = { nudge: Missing[]; paused: Missing[]; noGroup: Missing[] };

export function select(ctx: Ctx, list: Missing[], shadow: boolean): Selection {
  const s: Selection = { nudge: [], paused: [], noGroup: [] };
  for (const m of list) {
    if (ctx.pack.families.pausedUntil(m.studentId) !== undefined) s.paused.push(m);
    else (reachable(ctx, m.studentId, shadow) === undefined ? s.noGroup : s.nudge).push(m);
  }
  return s;
}

/** Queues the reminder naming exactly `items`; one still waiting when the week closes is dropped. */
function enqueueNudge(ctx: Ctx, classId: string, threadId: string, st: { id: string; name: string }, items: MissingItem[], key: string, asked = false): { duplicate: boolean; refused: boolean } {
  const now = ctx.clock.now();
  const times = ctx.pack.submissions.weekTimes(classId);
  const week = openWeekAt(now, times);
  const seen = sawWeek(ctx.pack, classId, week, st.id);
  const out = ctx.send(
    { threadId, threadKind: "group", ...toChild(ctx, "nudge", { name: givenName(st.name), missing: joinBi(items.map((i) => itemText(i, items))), seen, unseen: !seen, ...placeOf(ctx, ctx.settings.get<NudgesSettings>(classId), threadId, items) }) },
    { idempotencyKey: key, priority: 2, deadline: weekClosesAt(week, times), ...(asked ? { asked } : {}) },
  );
  return { duplicate: out.duplicate, refused: out.refused !== undefined };
}

/**
 * Sends one reminder to the student's private group, naming exactly the items. False when he may not write there. In quiet
 * hours a real reminder is not queued for later: it is held in `f_nudges_held` and the tick checks again, when quiet hours
 * end, what is still missing (`releaseHeld`), so work that arrives in the night is never asked for in the morning.
 */
export function sendNudge(
  ctx: Ctx,
  o: { studentId: string; name: string; classId: string; items: MissingItem[]; key: string; shadow: boolean; source: "class" | "student"; by: string },
): { ok: true; at?: Date; duplicate: boolean } | { ok: false } {
  // A teacher asking in the child's own group decides for this child: a pause does not hold it back.
  const threadId = reachable(ctx, o.studentId, o.shadow, { evenPaused: o.source === "student" });
  if (threadId === undefined) return { ok: false };
  const now = ctx.clock.now();
  const at = familySendAt(ctx, now);
  if (at === undefined || o.shadow) {
    const sent = enqueueNudge(ctx, o.classId, threadId, { id: o.studentId, name: o.name }, o.items, o.key);
    return sent.refused ? { ok: false } : { ok: true, duplicate: sent.duplicate, ...(at ? { at } : {}) };
  }
  const held = ctx.db
    .prepare(
      `INSERT OR IGNORE INTO f_nudges_held ("key", student_id, class_id, name, assignment_ids_json, send_at, source, "by", state, created_at, asked)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'held', ?, ?)`,
    )
    .run(o.key, o.studentId, o.classId, o.name, JSON.stringify(o.items.map((i) => i.assignment.id)), at.toISOString(), o.source, o.by, now.toISOString(), ctx.pack.askedInTrial(FEATURE_ID, o.classId) ? 1 : 0);
  return { ok: true, duplicate: held.changes === 0, at };
}

/** A held reminder not released within this time after quiet hours ended (the bot was off) is dropped: loss over a stale reminder. */
const HELD_MAX_LATE_MS = 6 * HOUR;

type HeldRow = { key: string; student_id: string; class_id: string; name: string; assignment_ids_json: string; send_at: string; source: string; asked: number };

/**
 * Sends the reminders held through quiet hours whose time came, each checked again first: only the named items still
 * missing, never to a student paused in the meantime (unless a teacher asked for this very student) or a group he may not
 * write in. Nothing left: dropped. Marked before it is sent, so a failure never sends it twice.
 */
export function releaseHeld(ctx: Ctx, now: Date): number {
  const due = ctx.db.prepare("SELECT \"key\", student_id, class_id, name, assignment_ids_json, send_at, source, asked FROM f_nudges_held WHERE state = 'held' AND send_at <= ? ORDER BY send_at, \"key\"").all(now.toISOString()) as HeldRow[];
  let sent = 0;
  const close = (key: string, state: "sent" | "dropped", reason: string | null): boolean =>
    ctx.db.prepare("UPDATE f_nudges_held SET state = ?, reason = ?, closed_at = ? WHERE \"key\" = ? AND state = 'held'").run(state, reason, now.toISOString(), key).changes > 0;
  for (const r of due) {
    const named = JSON.parse(r.assignment_ids_json) as string[];
    const threadId = reachable(ctx, r.student_id, r.asked === 0 && modeOf(ctx) === "shadow", { evenPaused: r.source === "student" });
    const items = (openMissing(ctx, r.class_id, now, { studentId: r.student_id })[0]?.items ?? []).filter((i) => named.includes(i.assignment.id));
    const why =
      now.getTime() - new Date(r.send_at).getTime() > HELD_MAX_LATE_MS ? "too late" : threadId === undefined ? "paused or no group to write in" : items.length === 0 ? "nothing missing any more" : undefined;
    if (why !== undefined || threadId === undefined) {
      close(r.key, "dropped", why ?? "no group to write in");
      continue;
    }
    if (!close(r.key, "sent", null)) continue;
    enqueueNudge(ctx, r.class_id, threadId, { id: r.student_id, name: r.name }, items, r.key, r.asked === 1);
    sent++;
  }
  return sent;
}

/** The day (yyyy-mm-dd) a class reminder counts in: the day it goes. */
export const reminderDay = (ctx: Ctx, now: Date): string => vnDay(familySendAt(ctx, now) ?? now);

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
