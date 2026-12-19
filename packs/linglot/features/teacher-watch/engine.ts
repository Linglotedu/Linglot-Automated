import { biText, vnParts, type Bi, type FeatureCtx, type FeatureDb, type IncomingEvent, type Mode } from "@linglot/core";
import type { SessionRecord } from "../../src/domain/calendar.js";
import { StepLedger } from "../../src/domain/steps.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { looksLikeReport, zoomUrlIn } from "../../src/domain/text.js";
import type { LinglotServices } from "../../src/services.js";
import type { WatchSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "teacher-watch";

/** The fact BQL reads for a link sent after T−5 (Quy trình giáo viên 1; Điều 22 names the GV, so the fixed-amount row applies; BQL decides). */
export const LINK_RULE = "Điều 22: Gửi link Zoom muộn; Quy trình giáo viên 1";

/** The T−5 alert stays possible until this long after the lesson starts; past it the step is skipped, never run late. */
const ALERT_CLOSES_AFTER_MIN = 30;
const MIN = 60_000;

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

export const nudgeKey = (sessionId: string): string => `link-nudge:${sessionId}`;
export const alertKey = (sessionId: string): string => `link-alert:${sessionId}`;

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

type LinkRow = { by: string; at: string };
function linkOf(ctx: Ctx, sessionId: string): LinkRow | undefined {
  return ctx.db.prepare('SELECT "by", at FROM f_teacher_watch_links WHERE session_id = ?').get(sessionId) as LinkRow | undefined;
}

// --- the observer: a Zoom link in a main group ---------------------------------------------------------------------------

/**
 * A staff member of the class posted a Zoom link in the class's main group (its 1-1 group for a 1-1 class) on a lesson
 * day: it counts for the first session of that day that has not ended and has no link yet. A link seen after T−5 is a
 * fact for BQL about the GV (in every mode but off, marked shadow while the feature runs in shadow).
 */
/**
 * The active class whose main group (its 1-1 group for a 1-1 class) this message was posted in by a staff member of
 * the class; undefined for any other message.
 */
export function staffClassOf(ctx: Ctx, e: IncomingEvent): ClassRecord | undefined {
  if (e.kind !== "message" || e.threadKind !== "group" || e.fromSelf === true || !e.text) return undefined;
  const g = ctx.directory.group(e.threadId);
  if (!g?.active || g.classId === undefined) return undefined;
  const cls = ctx.pack.classes.get(g.classId);
  if (!cls || cls.status !== "active") return undefined;
  if (g.kind !== (cls.kind === "one_to_one" ? "one_to_one" : "main")) return undefined;
  if (!ctx.pack.people.isStaffOf(e.senderId, cls.id)) return undefined;
  return cls;
}

/** A lesson report the rules are sure of: the heading, or at least four of the five sections. */
export function surelyReport(text: string): boolean {
  const r = looksLikeReport(text);
  return r.score >= 4 || r.sections[0] === "heading";
}

export function onMessage(ctx: Ctx, e: IncomingEvent): void {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  if (!e.text) return;
  const url = zoomUrlIn(e.text);
  // A recording link (zoom.us/rec/…) or a lesson report is about a lesson that took place, never the next one's link.
  if (url === undefined || /\/rec\//iu.test(url) || surelyReport(e.text)) return;
  const cls = staffClassOf(ctx, e);
  if (!cls) return;

  const at = e.at;
  const session = ctx.pack.calendar
    .today(at)
    .find((s) => s.classId === cls.id && s.status === "planned" && s.endAt.getTime() > at.getTime() && linkOf(ctx, s.id) === undefined);
  if (!session) return;
  const added = ctx.db
    .prepare('INSERT INTO f_teacher_watch_links (session_id, "by", at, msg_id) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING')
    .run(session.id, e.senderId, at.toISOString(), e.msgId).changes;
  if (added === 0) return;
  ctx.pack.calendar.markZoomLink(session.id, at);
  const ledger = ledgerOf(ctx);
  ledger.markByPerson(nudgeKey(session.id), e.senderId, at);
  ledger.markByPerson(alertKey(session.id), e.senderId, at);

  const set = ctx.settings.get<WatchSettings>(cls.id);
  if (at.getTime() > session.startAt.getTime() - set.linkAlertBeforeMin * MIN) {
    ctx.pack.lapses.observe({
      personId: cls.gvId ?? e.senderId,
      classId: cls.id,
      rule: LINK_RULE,
      subjectKey: session.id,
      evidence: `Link phòng học gửi lúc ${hhmm(at)} ${ddmm(at)} (buổi học ${hhmm(session.startAt)}), người gửi ${e.senderId} / Lesson link posted at ${hhmm(at)} on ${ddmm(at)} (lesson at ${hhmm(session.startAt)}) by ${e.senderId}`,
      coveredByBot: false,
      shadow: mode === "shadow",
    });
  }
  ctx.pack.emit("zoom.link.seen", { sessionId: session.id, classId: cls.id, by: e.senderId, at, groupId: e.threadId });
}

// --- the tick: T−15 DM, T−5 alert ----------------------------------------------------------------------------------------

/**
 * Once a minute: for every planned session today, the T−15 DM to the GV and the T−5 alert to BQL while no link was seen.
 * The list comes from the calendar each time, so a cancelled or moved session is never acted on at its old time.
 */
export function tick(ctx: Ctx): void {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  const now = ctx.clock.now();
  for (const s of ctx.pack.calendar.today(now)) {
    if (s.status !== "planned") continue;
    const cls = ctx.pack.classes.get(s.classId);
    if (!cls || cls.status !== "active") continue;
    const set = ctx.settings.get<WatchSettings>(s.classId);
    try {
      linkNudge(ctx, s, set, now);
      linkAlert(ctx, s, set, now, mode);
    } catch (err) {
      ctx.log.error({ sessionId: s.id, err: msgOf(err) }, "teacher-watch link step failed");
    }
  }
}

function linkNudge(ctx: Ctx, s: SessionRecord, set: WatchSettings, now: Date): void {
  const ledger = ledgerOf(ctx);
  const key = nudgeKey(s.id);
  const T = s.startAt.getTime();
  const dueAt = T - set.linkNudgeBeforeMin * MIN;
  // The DM is useful until the alert; a setting that puts the alert first still leaves the DM a minute.
  const until = Math.max(T - set.linkAlertBeforeMin * MIN, dueAt + MIN);
  if (ledger.claim(key, { dueAt: new Date(dueAt), until: new Date(until), now }) !== "run") return;
  const link = linkOf(ctx, s.id);
  if (link) {
    ledger.markByPerson(key, link.by, new Date(link.at));
    return;
  }
  const gv = ctx.pack.people.gvOf(s.classId);
  if (gv === undefined) {
    ledger.finish(key, "failed", "the class has no GV");
    return;
  }
  try {
    const b = ctx.templates.both("watch-link-nudge", { classId: s.classId, time: hhmm(s.startAt), date: ddmm(s.startAt) });
    ctx.send({ threadId: gv, threadKind: "user", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:link-nudge:${s.classId}:${s.id}`, priority: 0, deadline: s.startAt });
    ledger.finish(key, "done");
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

function linkAlert(ctx: Ctx, s: SessionRecord, set: WatchSettings, now: Date, mode: Mode): void {
  const ledger = ledgerOf(ctx);
  const key = alertKey(s.id);
  const T = s.startAt.getTime();
  const dueAt = new Date(T - set.linkAlertBeforeMin * MIN);
  const until = new Date(T + ALERT_CLOSES_AFTER_MIN * MIN);
  if (ledger.claim(key, { dueAt, until, now }) !== "run") return;
  const link = linkOf(ctx, s.id);
  if (link) {
    ledger.markByPerson(key, link.by, new Date(link.at));
    return;
  }
  try {
    const cls = ctx.pack.classes.get(s.classId);
    const main = ctx.pack.classes.mainGroupOf(s.classId);
    const fixed = set.postFixedLinkAtT5 ? cls?.zoomLink : undefined;
    let posted = false;
    if (fixed !== undefined && main.ok) {
      const b = ctx.templates.both("watch-link-fixed", { classId: s.classId, time: hhmm(s.startAt), link: fixed });
      ctx.send(
        { threadId: main.groupId, threadKind: "group", ...biText(b) },
        { idempotencyKey: `${FEATURE_ID}:link-fixed:${s.classId}:${s.id}`, priority: 0, deadline: until },
      );
      posted = true;
      if (cls?.gvId !== undefined) {
        ctx.pack.lapses.observe({
          personId: cls.gvId,
          classId: s.classId,
          rule: LINK_RULE,
          subjectKey: s.id,
          evidence: `Chưa có link phòng học lúc ${hhmm(dueAt)} ${ddmm(dueAt)}, Linglot gửi link cố định của lớp / No lesson link at ${hhmm(dueAt)} on ${ddmm(dueAt)}, Linglot posted the class's fixed link`,
          coveredByBot: true,
          shadow: mode === "shadow",
        });
      }
    }
    if (mode === "shadow") {
      // An alert reaches BQL by Telegram and e-mail: in shadow it is not raised, the drafts and facts show what would happen.
      ledger.finish(key, "done", posted ? "shadow: fixed link drafted, no alert" : "shadow: no alert");
      return;
    }
    const text = alertText(s, set, { posted, fixed: fixed !== undefined, main });
    ctx.pack.alert({ level: "warn", key: `link-missing:${s.id}`, titleVi: text.title.vi, detailVi: text.detail.vi, titleEn: text.title.en, detailEn: text.detail.en });
    ledger.finish(key, "done", posted ? "alert raised, fixed link posted" : "alert raised");
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

function alertText(s: SessionRecord, set: WatchSettings, o: { posted: boolean; fixed: boolean; main: ReturnType<LinglotServices["classes"]["mainGroupOf"]> }): { title: Bi; detail: Bi } {
  const time = hhmm(s.startAt);
  const date = ddmm(s.startAt);
  const vi = [`Buổi học ${time} hôm nay (${date}) của lớp ${s.classId} còn ${set.linkAlertBeforeMin} phút nữa bắt đầu mà Linglot chưa thấy link phòng học nào trong nhóm chính của lớp.`];
  const en = [`Class ${s.classId}'s lesson at ${time} today (${date}) starts in ${set.linkAlertBeforeMin} minutes and Linglot has not seen a lesson link in the class's main group.`];
  if (o.posted) {
    vi.push("Linglot đã gửi link cố định của lớp vào nhóm chính. Nếu GV dùng link khác, hãy nhắc GV gửi link đó vào nhóm.");
    en.push("Linglot posted the class's fixed link to the main group. If the GV uses another link, ask the GV to post it in the group.");
  } else {
    if (!o.main.ok) {
      vi.push(o.fixed ? `Linglot không gửi link cố định của lớp: ${o.main.reason.vi}` : o.main.reason.vi);
      en.push(o.fixed ? `Linglot did not post the class's fixed link: ${o.main.reason.en}` : o.main.reason.en);
    }
    vi.push("Hãy nhắc GV gửi link ngay, hoặc tự gửi link vào nhóm chính của lớp.");
    en.push("Ask the GV to post the link now, or post it in the class's main group yourself.");
  }
  return {
    title: { vi: `Lớp ${s.classId} chưa có link phòng học (${time})`, en: `Class ${s.classId} has no lesson link (${time})` },
    detail: { vi: vi.join(" "), en: en.join(" ") },
  };
}
