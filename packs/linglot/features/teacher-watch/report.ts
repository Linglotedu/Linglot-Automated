import { z } from "zod";
import { biText, isoWeekVn, type Bi, type IncomingEvent, type Mode } from "@linglot/core";
import { weekdayOf, type SessionRecord } from "../../src/domain/calendar.js";
import { looksLikeReport } from "../../src/domain/text.js";
import { dueDatesFor } from "../../src/domain/weeks.js";
import { ddmm, FEATURE_ID, hhmm, ledgerOf, modeOf, msgOf, staffClassOf, surelyReport, type Ctx } from "./engine.js";
import { parseReport, reportHeadingOf, type ParsedReport } from "./report-parse.js";
import type { WatchSettings } from "./settings.js";

/** The fact BQL reads for a lesson report sent more than 3 hours after the lesson (Quy trình giáo viên 3; Điều 22). */
export const REPORT_RULE = "Điều 22: Gửi báo cáo buổi học muộn; Điều 19 b";
export const CLASSIFY_PROMPT = "report-classify";
export const EXTRACT_PROMPT = "report-extract";

/** The AI's answer on a borderline message counts only from this confidence. */
const MIN_CONFIDENCE = 0.7;
/** A report that names neither date nor lesson number belongs to the latest lesson that started at most this long before it. */
const MATCH_WITHIN_MS = 24 * 3_600_000;
/** A report that names its lesson's date or number may come this long after the lesson started (the late window is end + 24 h). */
const NAMED_WITHIN_MS = 48 * 3_600_000;
/** The late-report fact can still be recorded until this long after the lesson ends; past it the step is skipped. */
const LATE_CLOSES_AFTER_MIN = 24 * 60;
const MIN = 60_000;
const DAY_MS = 86_400_000;

export const reportNudgeKey = (sessionId: string): string => `report-nudge:${sessionId}`;
export const reportLateKey = (sessionId: string): string => `report-late:${sessionId}`;

/** What the fast tier may fill in when the rules left lines unread. Values are the teacher's own words. */
const aiReportSchema = z.object({
  headcount: z.object({ present: z.number().int().min(0), total: z.number().int().min(1) }).nullish(),
  content: z.string().nullish(),
  homework: z.string().nullish(),
  recordingUrl: z.string().nullish(),
  passcode: z.string().nullish(),
  nextLesson: z.string().nullish(),
  unreadable: z.array(z.string()).nullish(),
});

const FILLABLE = ["headcount", "content", "homework", "recordingUrl", "passcode", "nextLesson"] as const;

/** The setting `weekly-plan.saturdayDeadline`; 23:59 while that feature is not loaded. */
function saturdayDeadline(ctx: Ctx): string {
  try {
    return ctx.pack.settings.effective<{ saturdayDeadline: string }>("weekly-plan").saturdayDeadline;
  } catch {
    return "23:59";
  }
}

const sessionNo = (s: SessionRecord): string => (s.n === undefined ? "?" : String(s.n));

// --- the observer: a lesson report in a main group ------------------------------------------------------------------------

/** The rules, then the fast tier for a message with two or three of the five sections. Any AI failure: not a report. */
async function isReport(ctx: Ctx, text: string): Promise<boolean> {
  if (surelyReport(text)) return true;
  const score = looksLikeReport(text).score;
  if (score < 2) return false;
  try {
    const a = await ctx.ai.classify(["report", "other"], { text }, { tier: "fast", feature: FEATURE_ID, prompt: CLASSIFY_PROMPT });
    return a.choice === "report" && a.confidence >= MIN_CONFIDENCE;
  } catch (err) {
    ctx.log.warn({ err: msgOf(err) }, "lesson report check by the AI failed; the message is not counted as a report");
    return false;
  }
}

type Match = { session: SessionRecord; duplicate: boolean };

/**
 * The lesson a report is for, among the class's lessons that started before `at` and are not cancelled:
 * - the heading names a date ("21/12"): the lessons of that date within 48 hours, and none when there is no such lesson;
 * - else it names a lesson number that a lesson within 48 hours has: those lessons;
 * - else the lessons that started within 24 hours.
 * A lesson number then picks among lessons of the named date. Of what is left, the latest. When that lesson already has
 * a report the message is a repost or a correction (`duplicate`): it never goes to an earlier lesson.
 */
function sessionFor(ctx: Ctx, classId: string, text: string, at: Date): Match | undefined {
  const t = at.getTime();
  const recent = ctx.pack.calendar.list(classId, new Date(t - NAMED_WITHIN_MS), new Date(t + 1), { status: ["planned", "held"] }).filter((s) => s.startAt.getTime() <= t);
  const h = reportHeadingOf(text);
  let pool: SessionRecord[];
  if (h.day !== undefined && h.month !== undefined) {
    pool = recent.filter((s) => Number(s.date.slice(8, 10)) === h.day && Number(s.date.slice(5, 7)) === h.month);
    const byN = pool.filter((s) => h.n !== undefined && s.n === h.n);
    if (byN.length > 0) pool = byN;
  } else if (h.n !== undefined && recent.some((s) => s.n === h.n)) {
    pool = recent.filter((s) => s.n === h.n);
  } else {
    pool = recent.filter((s) => t - s.startAt.getTime() <= MATCH_WITHIN_MS);
  }
  const session = pool.at(-1);
  if (!session) return undefined;
  return { session, duplicate: ctx.pack.calendar.reportOf(session.id) !== undefined };
}

/**
 * Lines the rules could not place go to the fast tier once, for the fields still missing. Only missing fields are taken;
 * a recording link must appear in the text as given. The lines the AI could not place either stay unparsed. Any failure
 * keeps what the rules read.
 */
async function fillWithAi(ctx: Ctx, text: string, parsed: ParsedReport): Promise<ParsedReport> {
  const missing = FILLABLE.filter((k) => parsed[k] === undefined);
  if (parsed.unparsed.length === 0 || missing.length === 0) return parsed;
  let a: z.infer<typeof aiReportSchema>;
  try {
    a = await ctx.ai.extract(aiReportSchema, { text, system: `Thiếu / missing: ${missing.join(", ")}` }, { tier: "fast", feature: FEATURE_ID, prompt: EXTRACT_PROMPT });
  } catch (err) {
    ctx.log.warn({ err: msgOf(err) }, "lesson report lines not read by the AI; they are asked of the GV");
    return parsed;
  }
  const out: ParsedReport = { ...parsed };
  const nfc = text.normalize("NFC");
  for (const k of missing) {
    const v = a[k];
    if (v === null || v === undefined) continue;
    if (k === "headcount") out.headcount = v as { present: number; total: number };
    else if (typeof v === "string" && v.trim() !== "" && (k !== "recordingUrl" || nfc.includes(v.trim()))) out[k] = v.trim().normalize("NFC");
  }
  const unreadable = new Set((a.unreadable ?? []).map((l) => l.normalize("NFC").trim()));
  out.unparsed = parsed.unparsed.filter((l) => unreadable.has(l));
  return out;
}

/**
 * A lesson report from a staff member of the class in its main group: stored for the lesson it names (or the latest one),
 * the session marked held, the Workbook (named, or pages attached) made an assignment, and one DM to the GV listing
 * whatever is missing. A report after the late mark is a fact for BQL (or adds its time to the fact already there).
 * Recorded in every mode but off; in shadow the DM is a draft and the fact is marked shadow.
 */
export async function onReportMessage(ctx: Ctx, e: IncomingEvent): Promise<void> {
  const mode = modeOf(ctx);
  if (mode === "off" || !e.text) return;
  const r = looksLikeReport(e.text);
  if (r.score < 2 && r.sections[0] !== "heading") return;
  const cls = staffClassOf(ctx, e);
  if (!cls) return;
  const at = e.at;
  const match = sessionFor(ctx, cls.id, e.text, at);
  if (!match) {
    if (surelyReport(e.text)) ctx.log.info({ classId: cls.id, msgId: e.msgId }, "lesson report matched no lesson of the class (none of the date it names, or none in the last 24 hours)");
    return;
  }
  if (match.duplicate) {
    // A repost or a correction: the first report stays; nothing is stored for another lesson.
    if (surelyReport(e.text)) ctx.log.info({ classId: cls.id, sessionId: match.session.id, msgId: e.msgId }, "lesson report for a lesson that already has one; the first is kept");
    return;
  }
  const session = match.session;
  if (!(await isReport(ctx, e.text))) return;

  const parsed = await fillWithAi(ctx, e.text, parseReport(e.text));
  const workbook = parsed.workbookNamed || e.attachments.length > 0;
  const fields = {
    ...(parsed.headcount ? { headcount: parsed.headcount } : {}),
    ...(parsed.content === undefined ? {} : { content: parsed.content }),
    ...(parsed.homework === undefined ? {} : { homework: parsed.homework }),
    ...(parsed.recordingUrl === undefined ? {} : { recordingUrl: parsed.recordingUrl }),
    ...(parsed.passcode === undefined ? {} : { passcode: parsed.passcode }),
    ...(parsed.nextLesson === undefined ? {} : { nextLesson: parsed.nextLesson }),
    workbook,
    attachments: e.attachments.length,
  };
  const added = ctx.pack.calendar.recordReport(session.id, {
    msgId: e.msgId,
    receivedAt: at,
    fields,
    ratings: parsed.ratings,
    absentees: parsed.absentees,
    unparsed: parsed.unparsed,
    ...(parsed.recordingUrl === undefined ? {} : { recordingUrl: parsed.recordingUrl }),
  });
  if (!added) return;

  const set = ctx.settings.get<WatchSettings>(cls.id);
  const lateAt = session.endAt.getTime() + set.reportLateAfterMin * MIN;
  const ledger = ledgerOf(ctx);
  ledger.markByPerson(reportNudgeKey(session.id), e.senderId, at);
  const gv = ctx.pack.people.gvOf(cls.id);
  if (at.getTime() <= lateAt) ledger.markByPerson(reportLateKey(session.id), e.senderId, at);
  else if (gv !== undefined) lateReport(ctx, session, gv, at, mode);

  try {
    if (workbook) addWorkbook(ctx, session);
  } catch (err) {
    ctx.log.error({ sessionId: session.id, err: msgOf(err) }, "workbook assignment not added");
  }
  try {
    askForMissing(ctx, session, gv ?? e.senderId, parsed, workbook);
  } catch (err) {
    ctx.log.error({ sessionId: session.id, err: msgOf(err) }, "missing-items DM not sent");
  }
  ctx.pack.emit("report.received", { sessionId: session.id, classId: cls.id, by: e.senderId, at });
}

function lateReport(ctx: Ctx, s: SessionRecord, gv: string, at: Date, mode: Mode): void {
  const received = `Báo cáo nhận lúc ${hhmm(at)} ${ddmm(at)} / Report received at ${hhmm(at)} on ${ddmm(at)}`;
  if (ctx.pack.lapses.addEvidence({ rule: REPORT_RULE, personId: gv, subjectKey: s.id }, received)) return;
  ctx.pack.lapses.observe({
    personId: gv,
    classId: s.classId,
    rule: REPORT_RULE,
    subjectKey: s.id,
    evidence: `Buổi học kết thúc lúc ${hhmm(s.endAt)} ${ddmm(s.endAt)} / The lesson ended at ${hhmm(s.endAt)} on ${ddmm(s.endAt)}. ${received}`,
    coveredByBot: false,
    shadow: mode === "shadow",
  });
}

/** GV-4: the Workbook of the lesson, due per feature architecture §2.2, in the ISO week of its due date. */
function addWorkbook(ctx: Ctx, s: SessionRecord): void {
  const dueAt = dueDatesFor({ date: s.date, weekday: weekdayOf(s.date) }, saturdayDeadline(ctx)).workbook;
  ctx.pack.weeks.addAssignment({ classId: s.classId, isoWeek: isoWeekVn(dueAt), kind: "workbook", title: `Workbook buổi ${sessionNo(s)} (${ddmm(s.startAt)})`, dueAt, sessionId: s.id });
}

/** One DM listing everything missing from the report (decision 11); nothing when nothing is missing. */
function askForMissing(ctx: Ctx, s: SessionRecord, to: string, p: ParsedReport, workbook: boolean): void {
  const items: Bi[] = [];
  if (p.recordingUrl === undefined) items.push({ vi: "Link record của buổi học", en: "The recording link of the lesson" });
  if (!workbook) {
    items.push({ vi: "Bài tập Workbook (ảnh chụp bài, hoặc ghi rõ phần Workbook đã giao trong báo cáo)", en: "The Workbook exercise (photos of the pages, or the Workbook pages named in the report)" });
  }
  for (const line of p.unparsed) items.push({ vi: `Dòng Linglot chưa đọc được: “${line}”`, en: `A line Linglot could not read: “${line}”` });
  if (items.length === 0) return;
  const b = ctx.templates.both("watch-report-missing", { classId: s.classId, n: sessionNo(s), date: ddmm(s.startAt), items });
  ctx.send({ threadId: to, threadKind: "user", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:report-missing:${s.classId}:${s.id}`, priority: 2 });
}

// --- the tick: end + 2 h nudge, end + 3 h fact ------------------------------------------------------------------------------

/**
 * Once a minute: for every lesson of the last three days still without a report, the DM to the GV at end + 2 h and
 * the fact for BQL at end + 3 h. Cancelled and superseded lessons are not in the list.
 */
export function reportTick(ctx: Ctx): void {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  const now = ctx.clock.now();
  const seen = new Set<string>();
  for (let back = 2; back >= 0; back--) {
    const day = new Date(now.getTime() - back * DAY_MS);
    for (const s of ctx.pack.calendar.today(day)) {
      if (seen.has(s.id) || s.status !== "planned") continue;
      seen.add(s.id);
      if (s.endAt.getTime() > now.getTime()) continue;
      const cls = ctx.pack.classes.get(s.classId);
      if (!cls || cls.status !== "active") continue;
      const set = ctx.settings.get<WatchSettings>(s.classId);
      try {
        reportNudge(ctx, s, set, now);
        reportLate(ctx, s, set, now, mode);
      } catch (err) {
        ctx.log.error({ sessionId: s.id, err: msgOf(err) }, "teacher-watch report step failed");
      }
    }
  }
}

function reportNudge(ctx: Ctx, s: SessionRecord, set: WatchSettings, now: Date): void {
  const ledger = ledgerOf(ctx);
  const key = reportNudgeKey(s.id);
  const end = s.endAt.getTime();
  const dueAt = end + set.reportNudgeAfterMin * MIN;
  // The DM is useful until the report counts as late; a setting that puts the late mark first still leaves it a minute.
  const until = Math.max(end + set.reportLateAfterMin * MIN, dueAt + MIN);
  if (ledger.claim(key, { dueAt: new Date(dueAt), until: new Date(until), now }) !== "run") return;
  const report = ctx.pack.calendar.reportOf(s.id);
  if (report) {
    ledger.markByPerson(key, "report", report.receivedAt);
    return;
  }
  const gv = ctx.pack.people.gvOf(s.classId);
  if (gv === undefined) {
    ledger.finish(key, "failed", "the class has no GV");
    return;
  }
  try {
    const b = ctx.templates.both("watch-report-nudge", { classId: s.classId, n: sessionNo(s), date: ddmm(s.startAt), time: hhmm(s.startAt) });
    ctx.send({ threadId: gv, threadKind: "user", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:report-nudge:${s.classId}:${s.id}`, priority: 2, deadline: new Date(until) });
    ledger.finish(key, "done");
  } catch (err) {
    ledger.finish(key, "failed", msgOf(err));
    throw err;
  }
}

function reportLate(ctx: Ctx, s: SessionRecord, set: WatchSettings, now: Date, mode: Mode): void {
  const ledger = ledgerOf(ctx);
  const key = reportLateKey(s.id);
  const end = s.endAt.getTime();
  const dueAt = new Date(end + set.reportLateAfterMin * MIN);
  const until = new Date(Math.max(end + LATE_CLOSES_AFTER_MIN * MIN, dueAt.getTime() + MIN));
  if (ledger.claim(key, { dueAt, until, now }) !== "run") return;
  const report = ctx.pack.calendar.reportOf(s.id);
  if (report) {
    // On time: done by the GV. Late: the observer recorded the fact with the report's time.
    if (report.receivedAt.getTime() <= dueAt.getTime()) ledger.markByPerson(key, "report", report.receivedAt);
    else ledger.finish(key, "done", "late report recorded when it arrived");
    return;
  }
  const gv = ctx.pack.people.gvOf(s.classId);
  if (gv === undefined) {
    ledger.finish(key, "failed", "the class has no GV");
    return;
  }
  ctx.pack.lapses.observe({
    personId: gv,
    classId: s.classId,
    rule: REPORT_RULE,
    subjectKey: s.id,
    evidence: `Chưa có báo cáo buổi học lúc ${hhmm(dueAt)} ${ddmm(dueAt)} (buổi học kết thúc lúc ${hhmm(s.endAt)}) / No lesson report by ${hhmm(dueAt)} on ${ddmm(dueAt)} (the lesson ended at ${hhmm(s.endAt)})`,
    coveredByBot: false,
    shadow: mode === "shadow",
  });
  ledger.finish(key, "done", mode === "shadow" ? "shadow: fact recorded" : "fact recorded");
}
