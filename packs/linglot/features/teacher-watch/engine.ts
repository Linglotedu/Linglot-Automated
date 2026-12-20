import { vnParts, type Bi, type FeatureCtx, type FeatureDb, type IncomingEvent, type Mode } from "@linglot/core";
import { vnDay, type SessionRecord } from "../../src/domain/calendar.js";
import { StepLedger } from "../../src/domain/steps.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { looksLikeReport, parseHm, zoomUrlIn } from "../../src/domain/text.js";
import type { LinglotServices } from "../../src/services.js";
import { tellTeachers, type TellTeachers } from "../../src/teachers.js";
import type { WatchSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "teacher-watch";

/** The fact BQL reads for a link sent after T−5 (Quy trình giáo viên 1; Điều 22 names the GV, so the fixed-amount row applies; BQL decides). */
export const LINK_RULE = "Điều 22: Gửi link Zoom muộn; Quy trình giáo viên 1";

/** The message about the link stays possible until this long after the lesson starts; past it the step is skipped, never run late. */
const LINK_CLOSES_AFTER_MIN = 30;
export const MIN = 60_000;
export const DAY_MS = 86_400_000;
/** A first message this much later than its time (the bot was off) waits for the morning when it is night; one on time goes out. */
const LATE_FIRST_MS = 30 * MIN;

export const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);

/** One ledger per database handle, so the steps this run of the bot claimed are known to it until they finish. */
const ledgers = new WeakMap<FeatureDb, StepLedger>();
export function ledgerOf(ctx: Ctx): StepLedger {
  let l = ledgers.get(ctx.db);
  if (!l) {
    l = new StepLedger(ctx.db, "f_teacher_watch_steps", { clock: ctx.clock, log: ctx.log });
    ledgers.set(ctx.db, l);
  }
  return l;
}

const linkKey = (sessionId: string): string => `link-nudge:${sessionId}`;

/** This feature's own tasks: `teacher-watch:<what>:<class>:<session or week>`. */
export type OwnTask = "report" | "recording" | "heading" | "sheet" | "marking";
export const ownKey = (what: OwnTask, classId: string, about: string): string => `${FEATURE_ID}:${what}:${classId}:${about}`;
export function ownTask(key: string): { what: string; about: string } | undefined {
  const [feature, what, , ...about] = key.split(":");
  return feature === FEATURE_ID && what !== undefined ? { what, about: about.join(":") } : undefined;
}

// --- words ------------------------------------------------------------------------------------------------------------------

const pad = (n: number): string => String(n).padStart(2, "0");
export const hhmm = (d: Date): string => {
  const p = vnParts(d);
  return `${pad(p.hh)}:${pad(p.mm)}`;
};
export const ddmm = (d: Date): string => {
  const p = vnParts(d);
  return `${pad(p.d)}/${pad(p.m)}`;
};
export const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** "hôm nay", "hôm qua" or "ngày 22/12", as a teacher reads it at `now`. */
export function dayWord(d: Date, now: Date): Bi {
  if (vnDay(d) === vnDay(now)) return { vi: "hôm nay", en: "today" };
  if (vnDay(d) === vnDay(new Date(now.getTime() - DAY_MS))) return { vi: "hôm qua", en: "yesterday" };
  return { vi: `ngày ${ddmm(d)}`, en: `on ${ddmm(d)}` };
}

/**
 * How a teacher is addressed: "Cô Lan" first and then "cô"; "Cô (Thầy) Lan" and then "thầy (cô)" while nobody said which.
 * `addr` in the middle of a sentence, `Addr` at its start.
 */
export function addressOf(ctx: Ctx, personId: string | undefined): { teacher: string; addr: Bi; Addr: Bi } {
  const teacher = ctx.pack.people.callOf(personId ?? "");
  const vi = teacher.startsWith("Cô (Thầy)") ? "thầy (cô)" : (teacher.split(" ")[0] ?? "").toLocaleLowerCase("vi");
  return { teacher, addr: { vi, en: "you" }, Addr: { vi: vi.charAt(0).toLocaleUpperCase("vi") + vi.slice(1), en: "you" } };
}

// --- the night --------------------------------------------------------------------------------------------------------------

/** Inside the hours when teachers are not asked again (22:30 to 07:00). */
export function isQuiet(now: Date, set: Pick<WatchSettings, "quietFrom" | "quietUntil">): boolean {
  const p = vnParts(now);
  const at = p.hh * 60 + p.mm;
  const minutes = (hm: string): number => parseHm(hm).h * 60 + parseHm(hm).m;
  const [from, until] = [minutes(set.quietFrom), minutes(set.quietUntil)];
  return from <= until ? at >= from && at < until : at >= from || at < until;
}

/** A first message goes out at its time even at 22:45; one that comes late (the bot was off) waits for the morning. */
export const waitsForMorning = (now: Date, dueAt: Date, set: WatchSettings): boolean => isQuiet(now, set) && now.getTime() - dueAt.getTime() > LATE_FIRST_MS;

// --- writing to the teachers ------------------------------------------------------------------------------------------------

/** Writes to the class's teachers; with nobody to write to, the operations group is told so, once a day per class. */
export function tell(ctx: Ctx, o: TellTeachers): ReturnType<typeof tellTeachers> {
  const told = tellTeachers(ctx, o);
  if (!told.ok) ctx.pack.askOperations({ key: `${FEATURE_ID}:nobody:${o.classId}:${vnDay(ctx.clock.now())}`, feature: FEATURE_ID, classId: o.classId, text: told.reason });
  return told;
}

// --- the observer: a lesson link in a main group ----------------------------------------------------------------------------

/**
 * The active class whose main group (its 1-1 group for a 1-1 class) this message was posted in by a staff member of
 * the class; undefined for any other message.
 */
export function staffClassOf(ctx: Ctx, e: IncomingEvent): ClassRecord | undefined {
  if (e.kind !== "message" || e.threadKind !== "group" || e.fromSelf === true) return undefined;
  const g = ctx.directory.group(e.threadId);
  if (!g?.active || g.classId === undefined) return undefined;
  const cls = ctx.pack.classes.get(g.classId);
  if (!cls || cls.status !== "active") return undefined;
  if (g.kind !== (cls.kind === "one_to_one" ? "one_to_one" : "main")) return undefined;
  if (!ctx.pack.people.isStaffOf(e.senderId, cls.id)) return undefined;
  return cls;
}

/** The message's text with the address and title of a link sent as a card, which Zalo puts in an attachment. */
export const textWithLinks = (e: IncomingEvent): string =>
  [e.text ?? "", ...e.attachments.filter((a) => a.kind === "link").map((a) => `${a.name ?? ""} ${a.url ?? ""}`)].join("\n").trim();

/** A lesson report the rules are sure of: the heading, or at least four of the five sections. */
export function surelyReport(text: string): boolean {
  const r = looksLikeReport(text);
  return r.score >= 4 || r.sections[0] === "heading";
}

const hasLink = (ctx: Ctx, sessionId: string): boolean => ctx.db.prepare("SELECT 1 FROM f_teacher_watch_links WHERE session_id = ?").get(sessionId) !== undefined;

/**
 * A staff member of the class posted a lesson link in the class's main group on a lesson day: it counts for the first
 * session of that day that has not ended and has no link yet. A link after T−5 is a fact for the management about the
 * main teacher (marked shadow while the feature runs in shadow); the teachers hear of it once: at T−5 when nothing was
 * there, else when the late link is seen.
 */
export function onLink(ctx: Ctx, e: IncomingEvent): void {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  const url = zoomUrlIn(textWithLinks(e));
  // A recording link (zoom.us/rec/…) or a lesson report is about a lesson that took place, never the next one's link.
  if (url === undefined || /\/rec\//iu.test(url) || surelyReport(e.text ?? "")) return;
  const cls = staffClassOf(ctx, e);
  if (!cls) return;

  const at = e.at;
  const session = ctx.pack.calendar.today(at).find((s) => s.classId === cls.id && s.status === "planned" && s.endAt.getTime() > at.getTime() && !hasLink(ctx, s.id));
  if (!session) return;
  const added = ctx.db
    .prepare('INSERT INTO f_teacher_watch_links (session_id, "by", at, msg_id) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING')
    .run(session.id, e.senderId, at.toISOString(), e.msgId).changes;
  if (added === 0) return;
  ctx.pack.calendar.markZoomLink(session.id, at);

  const win = linkWindow(session, ctx.settings.get<WatchSettings>(cls.id));
  if (at.getTime() > win.dueAt.getTime()) {
    ctx.pack.lapses.observe({
      personId: cls.gvId ?? e.senderId,
      classId: cls.id,
      rule: LINK_RULE,
      subjectKey: session.id,
      evidence: `Link phòng học gửi lúc ${hhmm(at)} ${ddmm(at)} (buổi học ${hhmm(session.startAt)}), người gửi ${e.senderId} / Lesson link posted at ${hhmm(at)} on ${ddmm(at)} (lesson at ${hhmm(session.startAt)}) by ${e.senderId}`,
      coveredByBot: false,
      shadow: mode === "shadow",
    });
    linkStep(ctx, session, win, "watch-link-late");
  }
  ledgerOf(ctx).markByPerson(linkKey(session.id), e.senderId, at);
  ctx.pack.emit("zoom.link.seen", { sessionId: session.id, classId: cls.id, by: e.senderId, at, groupId: e.threadId });
}

// --- the tick: no link at T−5 -----------------------------------------------------------------------------------------------

function linkWindow(s: SessionRecord, set: WatchSettings): { dueAt: Date; until: Date } {
  return { dueAt: new Date(s.startAt.getTime() - set.linkAlertBeforeMin * MIN), until: new Date(s.startAt.getTime() + LINK_CLOSES_AFTER_MIN * MIN) };
}

/**
 * Once a minute: for every planned session today, the message to the class's teachers at T−5 while no link was seen. The list
 * comes from the calendar each time, so a cancelled or moved session is never acted on at its old time.
 */
export function linkTick(ctx: Ctx): void {
  if (modeOf(ctx) === "off") return;
  for (const s of ctx.pack.calendar.today(ctx.clock.now())) {
    if (s.status !== "planned" || ctx.pack.classes.get(s.classId)?.status !== "active" || s.createdAt.getTime() >= s.startAt.getTime() || hasLink(ctx, s.id)) continue;
    try {
      linkStep(ctx, s, linkWindow(s, ctx.settings.get<WatchSettings>(s.classId)), "watch-link-nudge");
    } catch (err) {
      ctx.log.error({ sessionId: s.id, err: msgOf(err) }, "teacher-watch link step failed");
    }
  }
}

/** One message per lesson about its link. No follow-up: a request for a link means nothing once the lesson is under way. */
function linkStep(ctx: Ctx, s: SessionRecord, win: { dueAt: Date; until: Date }, template: "watch-link-nudge" | "watch-link-late"): void {
  const ledger = ledgerOf(ctx);
  const key = linkKey(s.id);
  if (ledger.claim(key, { ...win, now: ctx.clock.now() }) !== "run") return;
  const main = ctx.pack.classes.mainGroupOf(s.classId);
  if (!main.ok) {
    // Without one confirmed main group Vinh cannot see the link: he does not say it is missing.
    ledger.finish(key, "failed", main.reason.en);
    return;
  }
  const about = template === "watch-link-nudge" ? { time: hhmm(s.startAt) } : { minutes: ctx.settings.get<WatchSettings>(s.classId).linkAlertBeforeMin };
  const text = ctx.templates.both(template, { ...addressOf(ctx, ctx.pack.people.gvOf(s.classId)), classId: s.classId, ...about });
  tell(ctx, { key: `${FEATURE_ID}:link:${s.classId}:${s.id}`, classId: s.classId, text, deadline: win.until });
  ledger.finish(key, "done");
}

/** A message about a link still queued when it is no use any more ("dừng gửi", an outage) is dropped, not sent late. */
export function onSendLate(ctx: Ctx, e: { outboxId: string }): void {
  ctx.pack.cancelQueued(e.outboxId, FEATURE_ID, "past its window: not sent");
}
