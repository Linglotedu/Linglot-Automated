import { z } from "zod";
import { aiIsAway, type AttachmentRef, type Bi, type IncomingEvent, type Mode } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import type { SessionRecord, SessionReport } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { parseReport, recordingUrlIn, reportHeadingOf, surelyReport, textWithLinks, type ParsedReport, type ReportHeading } from "../../src/domain/report-parse.js";
import { looksLikeReport } from "../../src/domain/text.js";
import { addressOf } from "../../src/teachers.js";
import { DAY_MS, dayWord, ddmm, FEATURE_ID, hhmm, ledgerOf, MIN, modeOf, ownKey, staffClassOf, tell, waitsForMorning, type Ctx } from "./engine.js";
import type { WatchSettings } from "./settings.js";

/** The fact BQL reads for a lesson report sent more than 3 hours after the lesson (Quy trình giáo viên 3; Điều 22). */
export const REPORT_RULE = "Điều 22: Gửi báo cáo buổi học muộn; Điều 19 b";
export const CLASSIFY_PROMPT = "report-classify";
export const EXTRACT_PROMPT = "report-extract";
const PICTURE_PROMPT = "report-picture";
/** Pictures of one message that are looked at. */
const MAX_PICTURES = 3;

/** The AI's answer on a borderline message counts only from this confidence. */
const MIN_CONFIDENCE = 0.7;
/** A report that names neither date nor lesson number belongs to the latest lesson that started at most this long before it. */
const MATCH_WITHIN_MS = 24 * 3_600_000;
/** A report that names its lesson's number may come this long after the lesson started. */
const NUMBERED_WITHIN_MS = 48 * 3_600_000;
/** A report that names its lesson's date may come this much later: a forgotten one, sent after the operations group was told. */
const DATED_WITHIN_MS = 14 * DAY_MS;
/** A first request about a report, or the late-report fact, is still made until this long after its time. */
const CLOSES_AFTER_MIN = 24 * 60;
/** A message that waits for the AI is given up this long after it came: then its lesson has no report. */
const UNREAD_FOR_MS = 20 * 3_600_000;

const reportNudgeKey = (sessionId: string): string => `report-nudge:${sessionId}`;
const reportLateKey = (sessionId: string): string => `report-late:${sessionId}`;
const recordingKey = (sessionId: string): string => `recording:${sessionId}`;

/** What the fast tier may fill in when the rules left lines unread. Values are the teacher's own words. */
const aiReportSchema = z.object({
  headcount: z.object({ present: z.number().int().min(0), total: z.number().int().min(1) }).nullish(),
  content: z.string().nullish(),
  homework: z.string().nullish(),
  recordingUrl: z.string().nullish(),
  passcode: z.string().nullish(),
  nextLesson: z.string().nullish(),
  ratings: z.array(z.object({ name: z.string().min(1), stars: z.number().int().min(1).max(5).nullish(), comment: z.string().nullish() })).nullish(),
  unreadable: z.array(z.string()).nullish(),
});

const pictureSchema = z.object({ report: z.boolean(), confidence: z.number().min(0).max(1), text: z.string().max(8000).nullish() });

const FILLABLE = ["headcount", "content", "homework", "recordingUrl", "passcode", "nextLesson"] as const;

// --- the observer: a lesson report in a main group ------------------------------------------------------------------------

/** The rules, then the fast tier for a message with two or three of the five sections. A failed answer: not a report. While the AI is away it throws, as `readPictures` does. */
async function isReport(ctx: Ctx, text: string): Promise<boolean> {
  if (surelyReport(text)) return true;
  const score = looksLikeReport(text).score;
  if (score < 2) return false;
  try {
    const a = await ctx.ai.classify(["report", "other"], { text }, { tier: "fast", feature: FEATURE_ID, prompt: CLASSIFY_PROMPT, effort: "none", maxTokens: 128 });
    return a.choice === "report" && a.confidence >= MIN_CONFIDENCE;
  } catch (err) {
    if (aiIsAway(err)) throw err;
    ctx.log.warn({ err: msgOf(err) }, "lesson report check by the AI failed; the message is not counted as a report");
    return false;
  }
}

type Match = { session: SessionRecord; duplicate: boolean };

const two = (n: number): string => String(n).padStart(2, "0");
const headingDate = (h: ReportHeading): string | undefined => (h.day === undefined || h.month === undefined ? undefined : `${two(h.day)}/${two(h.month)}`);

/** The stored report says the same as this text: a repost, not another lesson's report under an old heading. */
function sameReport(r: SessionReport | undefined, text: string): boolean {
  const f = (r?.fields ?? {}) as { content?: string; homework?: string };
  const p = parseReport(text);
  return f.content === p.content && f.homework === p.homework;
}

/**
 * The lesson a report is for, among the class's lessons that started before `at` and are not cancelled: the one of the date its
 * heading names; else the one with the number it names; else the latest of the last 24 hours. The heading may be wrong (a copied
 * report whose date nobody changed): when it names no lesson of the class, or one whose report was another text, the report goes
 * to the latest lesson of the last 24 hours and the teachers are asked about the heading. `duplicate`: that lesson has a report.
 */
function sessionFor(ctx: Ctx, cls: ClassRecord, text: string, at: Date): Match | undefined {
  const t = at.getTime();
  const past = ctx.pack.calendar.list(cls.id, new Date(t - DATED_WITHIN_MS), new Date(t + 1), { status: ["planned", "held"] });
  const within = (ms: number): SessionRecord[] => past.filter((s) => t - s.startAt.getTime() <= ms);
  const reported = (s: SessionRecord): boolean => ctx.pack.calendar.reportOf(s.id) !== undefined;
  const latest = within(MATCH_WITHIN_MS).at(-1);
  const h = reportHeadingOf(text);
  const date = headingDate(h);
  let named: SessionRecord | undefined;
  if (date !== undefined) {
    const ofDay = past.filter((s) => ddmm(s.startAt) === date);
    named = ofDay.filter((s) => h.n !== undefined && s.n === h.n).at(-1) ?? ofDay.at(-1);
  } else if (h.n !== undefined) named = within(NUMBERED_WITHIN_MS).filter((s) => s.n === h.n).at(-1);
  else named = latest;
  const oldHeading = (s: SessionRecord): boolean => latest !== undefined && s.id !== latest.id && reported(s) && !reported(latest) && !sameReport(ctx.pack.calendar.reportOf(s.id), text);
  const session = named === undefined || oldHeading(named) ? latest : named;
  return session === undefined ? undefined : { session, duplicate: reported(session) };
}

/**
 * What the heading says against the calendar, when they differ. The number counts only for a class whose start date is known (else
 * Vinh's own count is a guess), and not when the report before differed by as much: the teacher counts another way, and was asked.
 */
function headingProblem(ctx: Ctx, cls: ClassRecord, s: SessionRecord, h: ReportHeading): { wrote: Bi; found: Bi } | undefined {
  const wrote: Bi[] = [];
  const found: Bi[] = [];
  const date = headingDate(h);
  if (date !== undefined && date !== ddmm(s.startAt)) {
    wrote.push({ vi: `ngày ${date}`, en: `the date ${date}` });
    found.push({ vi: `ngày ${ddmm(s.startAt)}`, en: `the date ${ddmm(s.startAt)}` });
  }
  if (h.n !== undefined && s.n !== undefined && cls.startDate !== undefined && h.n !== s.n && !countsAnotherWay(ctx, s, h.n - s.n)) {
    wrote.push({ vi: `buổi ${h.n}`, en: `lesson ${h.n}` });
    const inPlan = ctx.pack.calendar.numberInPlan(s);
    found.push({ vi: `buổi ${s.n}${inPlan ? " (số ghi trong tab KẾ HOẠCH)" : ""}`, en: `lesson ${s.n}${inPlan ? " (as the tab KẾ HOẠCH has it)" : ""}` });
  }
  const join = (x: Bi[]): Bi => ({ vi: x.map((b) => b.vi).join(", "), en: x.map((b) => b.en).join(", ") });
  return wrote.length === 0 ? undefined : { wrote: join(wrote), found: join(found) };
}

function countsAnotherWay(ctx: Ctx, s: SessionRecord, by: number): boolean {
  const before = ctx.pack.calendar.list(s.classId, new Date(s.startAt.getTime() - 60 * DAY_MS), s.startAt, { status: ["held"] });
  for (const p of before.reverse()) {
    const n = (ctx.pack.calendar.reportOf(p.id)?.fields as { headingN?: number } | undefined)?.headingN;
    if (n !== undefined) return p.n !== undefined && n - p.n === by;
  }
  return false;
}

/**
 * Lines the rules could not place go to the fast tier once, for the fields still missing, and for ratings given to several students together. Only missing fields are taken;
 * a recording link must appear in the text as given. The lines the AI could not place either stay unparsed. Any failure
 * keeps what the rules read.
 */
async function fillWithAi(ctx: Ctx, text: string, parsed: ParsedReport): Promise<ParsedReport> {
  const missing = FILLABLE.filter((k) => parsed[k] === undefined);
  const grouped = parsed.grouped === true;
  if (!grouped && (parsed.unparsed.length === 0 || missing.length === 0)) return parsed;
  let a: z.infer<typeof aiReportSchema>;
  try {
    a = await ctx.ai.extract(aiReportSchema, { text, system: `Thiếu / missing: ${[...missing, ...(grouped ? ["ratings"] : [])].join(", ")}` }, { tier: "fast", feature: FEATURE_ID, prompt: EXTRACT_PROMPT, effort: "none", maxTokens: 1024 });
  } catch (err) {
    ctx.log.warn({ err: msgOf(err) }, "lesson report lines not read by the AI; they stay unread");
    // What the rules made of a table of ratings names nobody for sure: only lines with stars of their own are kept.
    return grouped ? { ...parsed, ratings: parsed.ratings.filter((r) => r.stars !== undefined) } : parsed;
  }
  const out: ParsedReport = { ...parsed };
  const nfc = text.normalize("NFC");
  for (const k of missing) {
    const v = a[k];
    if (v === null || v === undefined) continue;
    if (k === "headcount") out.headcount = v as { present: number; total: number };
    else if (typeof v === "string" && v.trim() !== "" && (k !== "recordingUrl" || nfc.includes(v.trim()))) out[k] = v.trim().normalize("NFC");
  }
  if (grouped) {
    const read = (a.ratings ?? []).filter((r) => nfc.includes(r.name.trim().normalize("NFC")));
    out.ratings = read.length === 0
      ? parsed.ratings.filter((r) => r.stars !== undefined)
      : read.map((r) => ({ name: r.name.trim().normalize("NFC"), ...(r.stars ? { stars: r.stars } : {}), ...(r.comment ? { comment: r.comment.trim().normalize("NFC") } : {}) }));
  }
  const unreadable = new Set((a.unreadable ?? []).map((l) => l.normalize("NFC").trim()));
  out.unparsed = parsed.unparsed.filter((l) => unreadable.has(l));
  return out;
}

/**
 * A message of a staff member in the class's main group after a lesson: its report, or its recording link sent apart. A report is
 * stored for its lesson and the lesson marked held; a heading that does not fit the calendar is asked about at once, a missing
 * recording a few minutes later (`reportTick`). A report after the late mark is a fact for the management. Recorded in every mode but
 * off; in shadow the messages are drafts and the fact is marked shadow. What only the AI could tell waits while it is away (`readWaiting`).
 */
export async function onReportMessage(ctx: Ctx, e: IncomingEvent): Promise<void> {
  try {
    await readMessage(ctx, e);
  } catch (err) {
    const cls = aiIsAway(err) ? staffClassOf(ctx, e) : undefined;
    if (!cls) throw err;
    ctx.db.prepare("INSERT OR IGNORE INTO f_teacher_watch_unread (msg_id, class_id, event_json, at) VALUES (?, ?, ?, ?)").run(e.msgId, cls.id, JSON.stringify(e), e.at.toISOString());
    ctx.log.warn({ classId: cls.id, msgId: e.msgId }, "the AI is away: a possible lesson report waits for it");
  }
}

/** The messages that came while the AI was away, read once it is back. Each counts from when it was sent. */
export async function readWaiting(ctx: Ctx): Promise<void> {
  if (modeOf(ctx) === "off") return;
  const rows = ctx.db.prepare("SELECT msg_id, event_json, at FROM f_teacher_watch_unread ORDER BY at").all() as { msg_id: string; event_json: string; at: string }[];
  for (const r of rows) {
    try {
      await readMessage(ctx, { ...(JSON.parse(r.event_json) as IncomingEvent), at: new Date(r.at) });
    } catch (err) {
      if (aiIsAway(err) && ctx.clock.now().getTime() - new Date(r.at).getTime() < UNREAD_FOR_MS) return;
      ctx.log.warn({ msgId: r.msg_id, err: msgOf(err) }, "a possible lesson report was not read; it is not counted as one");
    }
    ctx.db.prepare("DELETE FROM f_teacher_watch_unread WHERE msg_id = ?").run(r.msg_id);
  }
}

async function readMessage(ctx: Ctx, e: IncomingEvent): Promise<void> {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  const text = e.text ?? "";
  const r = looksLikeReport(text);
  const maybeReport = r.score >= 2 || r.sections[0] === "heading";
  const url = recordingUrlIn(textWithLinks(e));
  const photos = e.attachments.filter((a) => a.kind === "photo");
  if (!maybeReport && url === undefined && photos.length === 0) return;
  const cls = staffClassOf(ctx, e);
  if (!cls) return;
  if (maybeReport && (await reportMessage(ctx, e, cls, text, mode))) return;
  if (photos.length > 0) {
    const read = await readPictures(ctx, cls, photos, text, e.at);
    if (read !== undefined && (await reportMessage(ctx, e, cls, read, mode, true))) return;
  }
  if (url !== undefined) recordingApart(ctx, cls, url, e.at);
}

/**
 * What a picture says when it is a lesson's report: teachers often send the report as an image. Looked at only while a lesson of
 * the last 24 hours has no report yet, so other pictures cost nothing. A web address read off a picture is not one to keep.
 */
async function readPictures(ctx: Ctx, cls: ClassRecord, photos: AttachmentRef[], words: string, at: Date): Promise<string | undefined> {
  const t = at.getTime();
  const waiting = ctx.pack.calendar.list(cls.id, new Date(t - MATCH_WITHIN_MS), new Date(t + 1), { status: ["planned", "held"] }).some((s) => ctx.pack.calendar.reportOf(s.id) === undefined);
  if (!waiting) return undefined;
  try {
    const images: string[] = [];
    for (const p of photos.slice(0, MAX_PICTURES)) images.push((await ctx.media.get(p)).path);
    const a = await ctx.ai.extract(pictureSchema, { images, ...(words.trim() === "" ? {} : { text: words }) }, { tier: "look", feature: FEATURE_ID, prompt: PICTURE_PROMPT, effort: "none", maxTokens: 2048 });
    if (!a.report || a.confidence < MIN_CONFIDENCE || !a.text) return undefined;
    return a.text.replace(/https?:\/\/\S+/gu, "").trim();
  } catch (err) {
    if (aiIsAway(err)) throw err;
    ctx.log.warn({ err: msgOf(err), classId: cls.id }, "picture in the main group not read; it is not counted as a lesson report");
    return undefined;
  }
}

/** True when the message is a lesson's report (new or sent again). `pictured`: its text was read off a picture and is surely a report. */
async function reportMessage(ctx: Ctx, e: IncomingEvent, cls: ClassRecord, text: string, mode: Mode, pictured = false): Promise<boolean> {
  const at = e.at;
  const match = sessionFor(ctx, cls, text, at);
  if (!match) {
    if (surelyReport(text)) ctx.log.info({ classId: cls.id, msgId: e.msgId }, "lesson report matched no lesson of the class (none of the date it names, and none in the last 24 hours)");
    return false;
  }
  const session = match.session;
  const heading = reportHeadingOf(text);
  if (match.duplicate) {
    if (!pictured && !surelyReport(text)) return false;
    // Sent again, perhaps corrected: the first report stays, but what it lacked may be here now.
    ctx.log.info({ classId: cls.id, sessionId: session.id, msgId: e.msgId }, "lesson report for a lesson that already has one; the first is kept");
    const url = recordingOf(parseReport(text));
    if (url !== undefined) recorded(ctx, session, url);
    if (headingProblem(ctx, cls, session, heading) === undefined) ctx.pack.teacherTasks.done(ownKey("heading", cls.id, session.id));
    return true;
  }
  if (!pictured && !(await isReport(ctx, text))) return false;

  const parsed = await fillWithAi(ctx, text, parseReport(text));
  const recordingUrl = recordingOf(parsed);
  const problem = headingProblem(ctx, cls, session, heading);
  const fields = {
    ...(parsed.headcount ? { headcount: parsed.headcount } : {}),
    ...(parsed.content === undefined ? {} : { content: parsed.content }),
    ...(parsed.homework === undefined ? {} : { homework: parsed.homework }),
    ...(recordingUrl === undefined ? {} : { recordingUrl }),
    ...(parsed.passcode === undefined ? {} : { passcode: parsed.passcode }),
    ...(parsed.nextLesson === undefined ? {} : { nextLesson: parsed.nextLesson }),
    ...(heading.n === undefined ? {} : { headingN: heading.n }),
    workbook: parsed.workbookNamed || (!pictured && e.attachments.length > 0),
    attachments: pictured ? 0 : e.attachments.length,
  };
  const added = ctx.pack.calendar.recordReport(session.id, {
    msgId: e.msgId,
    receivedAt: at,
    fields,
    ratings: parsed.ratings,
    absentees: parsed.absentees,
    unparsed: parsed.unparsed,
    ...(recordingUrl === undefined ? {} : { recordingUrl }),
  });
  if (!added) return true;

  const set = ctx.settings.get<WatchSettings>(cls.id);
  const lateAt = session.endAt.getTime() + set.reportLateAfterMin * MIN;
  const ledger = ledgerOf(ctx);
  ledger.markByPerson(reportNudgeKey(session.id), e.senderId, at);
  ctx.pack.teacherTasks.done(ownKey("report", cls.id, session.id));
  const gv = ctx.pack.people.gvOf(cls.id);
  if (at.getTime() <= lateAt) ledger.markByPerson(reportLateKey(session.id), e.senderId, at);
  else if (gv !== undefined) lateReport(ctx, session, gv, at, mode);

  if (problem) {
    try {
      const date = ddmm(session.startAt);
      tell(ctx, {
        key: ownKey("heading", cls.id, session.id),
        classId: cls.id,
        text: ctx.templates.both("watch-report-heading", { ...addressOf(ctx, ctx.pack.people.askedOf(cls.id)), classId: cls.id, ...problem }),
        task: { text: { vi: `xem lại ngày và số buổi trong báo cáo buổi học ngày ${date} lớp ${cls.id}`, en: `check the date and lesson number in class ${cls.id}'s report of ${date}` } },
      });
    } catch (err) {
      ctx.log.error({ sessionId: session.id, err: msgOf(err) }, "question about the report's heading not sent");
    }
  }
  ctx.pack.emit("report.received", { sessionId: session.id, classId: cls.id, by: e.senderId, at });
  return true;
}

/** The recording link of a report: in its own section, or on a line no section claims (often the last one). */
const recordingOf = (p: ParsedReport): string | undefined => p.recordingUrl ?? p.unparsed.map((l) => recordingUrlIn(l)).find((u) => u !== undefined);

/** A recording link in a message of its own, before or after the report: it belongs to the latest lesson of the last 48 hours without one. */
function recordingApart(ctx: Ctx, cls: ClassRecord, url: string, at: Date): void {
  const t = at.getTime();
  const session = ctx.pack.calendar
    .list(cls.id, new Date(t - NUMBERED_WITHIN_MS), new Date(t + 1), { status: ["planned", "held"] })
    .filter((s) => s.recordingUrl === undefined)
    .at(-1);
  if (session) recorded(ctx, session, url);
}

function recorded(ctx: Ctx, s: SessionRecord, url: string): void {
  ctx.pack.calendar.setRecording(s.id, url);
  ctx.pack.teacherTasks.done(ownKey("recording", s.classId, s.id));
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

// --- the tick: no report after 1 h, the late fact at 3 h, no recording 5 min after the report -------------------------------

/**
 * Once a minute, for the lessons of the last three days: the request for a missing report at end + 1 h, the fact for the management
 * at end + 3 h, and the request for a missing recording. Cancelled and superseded lessons are not in the list. A class whose message
 * waits for the AI is not said to lack a report.
 */
export function reportTick(ctx: Ctx): void {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  const now = ctx.clock.now();
  const unread = new Set((ctx.db.prepare("SELECT DISTINCT class_id FROM f_teacher_watch_unread").all() as { class_id: string }[]).map((r) => r.class_id));
  for (let back = 2; back >= 0; back--) {
    for (const s of ctx.pack.calendar.today(new Date(now.getTime() - back * DAY_MS))) {
      if (ctx.pack.classes.get(s.classId)?.status !== "active") continue;
      const set = ctx.settings.get<WatchSettings>(s.classId);
      try {
        if (s.status === "held") recordingNudge(ctx, s, set, now);
        // A lesson put on the calendar after it was over (a class set up mid-week) was never asked about at its time.
        else if (s.endAt.getTime() <= now.getTime() && s.createdAt.getTime() < s.endAt.getTime() && !unread.has(s.classId)) {
          reportNudge(ctx, s, set, now);
          reportLate(ctx, s, set, now, mode);
        }
      } catch (err) {
        ctx.log.error({ sessionId: s.id, err: msgOf(err) }, "teacher-watch report step failed");
      }
    }
  }
}

/** One request to the class's teachers about a lesson, once, with its task; held until the morning when it comes late at night, and over a day off. */
function request(ctx: Ctx, s: SessionRecord, o: { step: string; dueAt: Date; what: "report" | "recording"; template: string; task: Bi }, set: WatchSettings, now: Date): void {
  if (now.getTime() < o.dueAt.getTime() || waitsForMorning(now, o.dueAt, set) || ctx.pack.classes.offOn(s.classId)) return;
  const ledger = ledgerOf(ctx);
  if (ledger.claim(o.step, { dueAt: o.dueAt, until: new Date(o.dueAt.getTime() + CLOSES_AFTER_MIN * MIN), now }) !== "run") return;
  try {
    tell(ctx, {
      key: ownKey(o.what, s.classId, s.id),
      classId: s.classId,
      text: ctx.templates.both(o.template, { ...addressOf(ctx, ctx.pack.people.askedOf(s.classId)), classId: s.classId, day: dayWord(s.startAt, now) }),
      task: { text: o.task },
    });
    ledger.finish(o.step, "done");
  } catch (err) {
    ledger.finish(o.step, "failed", msgOf(err));
    throw err;
  }
}

function reportNudge(ctx: Ctx, s: SessionRecord, set: WatchSettings, now: Date): void {
  // Without one confirmed main group Vinh sees no reports: he does not say one is missing.
  if (!ctx.pack.classes.mainGroupOf(s.classId).ok) return;
  const date = ddmm(s.startAt);
  const task = { vi: `gửi báo cáo buổi học ngày ${date} lớp ${s.classId} lên nhóm chính`, en: `post the report of class ${s.classId}'s lesson of ${date} in the main group` };
  request(ctx, s, { step: reportNudgeKey(s.id), dueAt: new Date(s.endAt.getTime() + set.reportNudgeAfterMin * MIN), what: "report", template: "watch-report-nudge", task }, set, now);
}

function recordingNudge(ctx: Ctx, s: SessionRecord, set: WatchSettings, now: Date): void {
  if (s.reportAt === undefined || s.recordingUrl !== undefined) return;
  const dueAt = new Date(s.reportAt.getTime() + set.recordingWaitMin * MIN);
  // A report from before this was watched for is left alone.
  if (now.getTime() >= dueAt.getTime() + CLOSES_AFTER_MIN * MIN) return;
  const date = ddmm(s.startAt);
  const task = { vi: `bổ sung link record buổi học ngày ${date} lớp ${s.classId}`, en: `add the recording link of class ${s.classId}'s lesson of ${date}` };
  request(ctx, s, { step: recordingKey(s.id), dueAt, what: "recording", template: "watch-recording", task }, set, now);
}

function reportLate(ctx: Ctx, s: SessionRecord, set: WatchSettings, now: Date, mode: Mode): void {
  const ledger = ledgerOf(ctx);
  const key = reportLateKey(s.id);
  const end = s.endAt.getTime();
  const dueAt = new Date(end + set.reportLateAfterMin * MIN);
  const until = new Date(Math.max(end + CLOSES_AFTER_MIN * MIN, dueAt.getTime() + MIN));
  if (ledger.claim(key, { dueAt, until, now }) !== "run") return;
  const report = ctx.pack.calendar.reportOf(s.id);
  if (report) {
    // On time: done by the GV. Late: the observer recorded the fact with the report's time.
    if (report.receivedAt.getTime() <= dueAt.getTime()) ledger.markByPerson(key, "report", report.receivedAt);
    else ledger.finish(key, "done", "late report recorded when it arrived");
    return;
  }
  const gv = ctx.pack.people.gvOf(s.classId);
  if (gv === undefined || !ctx.pack.classes.mainGroupOf(s.classId).ok) {
    ledger.finish(key, "failed", "the class has no GV, or no main group where a report would be seen");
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
