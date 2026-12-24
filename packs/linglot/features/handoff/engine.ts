import { biText, foldVi, type Bi, type CoreEvents, type FeatureCtx, type IncomingEvent } from "@linglot/core";
import {
  classHours,
  codeOf,
  escalateDue,
  familySendAt,
  handOff,
  inWorkingHours,
  lastMessagesOf,
  whenOf,
  whereOf,
  workingMinutesBetween,
} from "../../src/conversation/handoff.js";
import type { LinglotServices } from "../../src/services.js";
import { tellTeachers } from "../../src/teachers.js";
import type { HandoffSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "handoff";

/** Groups the watch follows: a class main group and a family's private or 1-1 group, confirmed by a person. */
const WATCHED_KINDS = new Set(["main", "private", "one_to_one"]);
const FAMILY_KINDS = new Set(["private", "one_to_one"]);

/** What a handed-off message is, for the person asked. */
export const WHAT = {
  watch: { vi: "Tin của gia đình chưa ai trả lời", en: "A family's message nobody answered" },
  question: { vi: "Câu hỏi của gia đình", en: "A family's question" },
  extension: { vi: "Gia đình xin gia hạn nộp bài", en: "The family asks for more time for homework" },
  excused: { vi: "Gia đình xin nộp bài muộn, có lý do nên {{me}} để tối thứ 7 mới nhắc", en: "The family has a reason for late homework, so I remind them on Saturday evening" },
  dispute: {
    vi: "Gia đình không đồng ý với điều Vinh ghi nhận (nói đã nộp bài mà vẫn bị ghi thiếu, hoặc bài chấm có câu chấm sai)",
    en: "The family disagrees with what Vinh recorded (work handed in but marked missing, or an item they think was graded wrong)",
  },
  fees: { vi: "Gia đình hỏi về học phí", en: "A family asks about fees" },
  policy: { vi: "Gia đình hỏi việc đổi lớp, bảo lưu hoặc nghỉ", en: "A family asks about changing class, deferring or leaving" },
  complaint: { vi: "Gia đình phàn nàn hoặc khiếu nại", en: "A family complains" },
  absence: { vi: "Gia đình báo nghỉ học", en: "The family reports an absence" },
  excuse: { vi: "Gia đình báo lý do (nộp muộn, vắng)", en: "The family gives a reason (late work, absence)" },
} satisfies Record<string, Bi>;

const settingsOf = (ctx: Ctx, classId?: string): HandoffSettings => ctx.settings.get<HandoffSettings>(classId);

// --- is it a question? -------------------------------------------------------------------------------------------------------

/** Words of a message that asks the centre something (folded); thanks and "ok" alone never count. */
const ASKS: RegExp[] = [
  /\?/u,
  /\b(khong|chua) (a|ha|nhi|vay|nhe)\b/u,
  /\b(the nao|bao gio|khi nao|luc nao|may gio|o dau|dau a|tai sao|vi sao|sao (lai|con|chua|khong)|lam sao|bao nhieu|co duoc khong|duoc khong|nhu nao)\b/u,
  /\b(cho (em|minh|chi|anh|toi) (hoi|xin)|xin phep|nho (co|thay|trung tam|ban)|giup (em|minh|chi|anh)|em muon hoi|hoi chut)\b/u,
  /\b(how|when|where|why|what|which|could you|can you|please)\b/u,
];
const THANKS_ONLY = /^(da\s+)?(em\s+|minh\s+)?(cam on|cam ong|thanks?|thank you|ok|oke|okay|vang|da vang|da|uh|u|yes)[\s!.a-z]*$/u;

/** True when a family member's message asks something a person should answer (narrow on purpose: thanks never count). */
export function needsAnswer(text: string): boolean {
  const t = foldVi(text).trim();
  if (t === "" || (THANKS_ONLY.test(t) && !t.includes("?"))) return false;
  return ASKS.some((re) => re.test(t));
}

// --- the parent-response watch -------------------------------------------------------------------------------------------------

export const STAFF_ROLES: ReadonlySet<string> = new Set(["admin", "bql", "chuyen_mon", "gv", "ta", "staff"]);
const isStaff = (ctx: Ctx, zaloId: string, classId: string): boolean =>
  ctx.directory.rolesOf(zaloId).some((r) => STAFF_ROLES.has(r.role)) || ctx.pack.people.isStaffOf(zaloId, classId);

/** The class (and, in a family's own group, the child) of a message from a family in a watched group; else undefined. */
function fromFamily(ctx: Ctx, threadId: string, senderId: string): { classId: string; studentId: string | undefined } | undefined {
  const g = ctx.directory.group(threadId);
  if (!g?.active || !g.confirmed || g.classId === undefined || !WATCHED_KINDS.has(g.kind) || isStaff(ctx, senderId, g.classId)) return undefined;
  return { classId: g.classId, studentId: FAMILY_KINDS.has(g.kind) ? ctx.pack.families.childOf(threadId)?.studentId : undefined };
}

/** A family member's question in a confirmed family or class group: the watch starts. Its text is not kept here. */
export function onMessage(ctx: Ctx, e: IncomingEvent): void {
  const from = fromFamily(ctx, e.threadId, e.senderId);
  if (!from || e.text === undefined || !needsAnswer(e.text)) return;
  ctx.db
    .prepare("INSERT OR IGNORE INTO f_handoff_waiting (msg_id, thread_id, class_id, student_id, sender_id, at, state) VALUES (?, ?, ?, ?, ?, ?, 'waiting')")
    .run(e.msgId, e.threadId, from.classId, from.studentId ?? null, e.senderId, e.at.toISOString());
}

type WaitingRow = { msg_id: string; thread_id: string; class_id: string; student_id: string | null; sender_id: string; at: string; state: string; case_n: number | null };

/**
 * True when someone answered the message: a staff member or the person on the account typed in the thread after it, or
 * Vinh answered it (a send, queued or sent, tied to the message or to a later message of the same sender: the pipeline's
 * reply and the family answer carry `msg:<id>`, a quote names the message). Vinh's reply to a family notice (an excuse, a
 * dispute, a question already handed to a person) is such an answer, so the same message is never handed off twice; only
 * the watch's own holding line is not. Reminders, nudges, announcements and other sends to the thread answer nobody and do
 * not count; a draft reaches nobody either.
 */
function replied(ctx: Ctx, r: WaitingRow): boolean {
  const typed = ctx.db
    .prepare(
      `SELECT direction, sender_id FROM messages
       WHERE thread_id = ? AND kind = 'message' AND at > ? AND msg_id <> ? AND direction IN ('in', 'self')`,
    )
    .all(r.thread_id, r.at, r.msg_id) as { direction: string; sender_id: string }[];
  if (typed.some((m) => m.direction === "self" || isStaff(ctx, m.sender_id, r.class_id))) return true;
  return (
    ctx.db
      .prepare(
        `SELECT 1 FROM outbox o
         WHERE o.thread_id = ? AND (o.purpose = 'message' OR o.idempotency_key LIKE 'like:%') AND o.state IN ('queued', 'sending', 'sent') AND NOT (o.feature = ? AND o.idempotency_key LIKE 'handoff:holding:%') AND o.created_at >= ?
           AND (json_extract(o.message_json, '$.quote.msgId') = ?
             OR o.correlation_id IN (SELECT 'msg:' || m.msg_id FROM messages m WHERE m.thread_id = ? AND m.sender_id = ? AND m.direction = 'in' AND m.at >= ?))
         LIMIT 1`,
      )
      .get(r.thread_id, FEATURE_ID, r.at, r.msg_id, r.thread_id, r.sender_id, r.at) !== undefined
  );
}

/** Hands one waiting message to the class's TA and GV (People.route "homework"), with the holding line in a family's group. */
function handWaiting(ctx: Ctx, r: WaitingRow, s: HandoffSettings): void {
  const now = ctx.clock.now();
  // Marked first: a failure later never hands the same message off twice (loss over a duplicate).
  const changed = ctx.db
    .prepare("UPDATE f_handoff_waiting SET state = 'handed', closed_at = ?, gv_id = ? WHERE msg_id = ? AND state = 'waiting'")
    .run(now.toISOString(), ctx.pack.people.gvOf(r.class_id) ?? null, r.msg_id).changes;
  if (changed === 0) return;
  const at = new Date(r.at);
  const text = (ctx.db.prepare("SELECT text FROM messages WHERE msg_id = ?").get(r.msg_id) as { text: string | null } | undefined)?.text;
  const h = handOff(ctx, {
    threadId: r.thread_id,
    topic: "homework",
    classId: r.class_id,
    ...(text === undefined || text === null ? {} : { text }),
    lastMessages: lastMessagesOf(ctx, r.thread_id, s.contextMessages, new Date(at.getTime() - 1)),
    ...(r.student_id === null ? {} : { studentId: r.student_id }),
    what: WHAT.watch,
    at,
    sourceKey: `watch:${r.msg_id}`,
  });
  ctx.db.prepare("UPDATE f_handoff_waiting SET case_n = ? WHERE msg_id = ?").run(h.n, r.msg_id);
  if (h.created && h.holding) {
    const notBefore = familySendAt(ctx, now);
    ctx.send({ threadId: r.thread_id, threadKind: "group", ...biText(h.holding) }, { idempotencyKey: `handoff:holding:${r.class_id}:${h.n}`, priority: 1, ...(notBefore ? { notBefore } : {}) });
  }
}

/** What the core's `family.needs-person` is about: who is asked, and what it is called. */
const NEEDS = { fees: { topic: "fees", what: WHAT.fees }, policy: { topic: "policy", what: WHAT.policy } } as const;
const COMPLAINT = { topic: "complaints", what: WHAT.complaint } as const;

/**
 * A message only a person may answer (the core's `family.needs-person`), in a confirmed group of a family or a class: put to
 * the operations group at once, under the key of the watch, so the same message is never handed on twice. The core says the
 * one line to the family.
 */
export function onNeedsPerson(ctx: Ctx, e: CoreEvents["family.needs-person"]): void {
  const from = fromFamily(ctx, e.threadId, e.senderId);
  if (!from) return;
  const { topic, what } = e.topic === "fees" || e.topic === "policy" ? NEEDS[e.topic] : COMPLAINT;
  const h = handOff(ctx, {
    threadId: e.threadId,
    topic,
    classId: from.classId,
    ...(e.text !== "" ? { text: e.text } : {}),
    lastMessages: lastMessagesOf(ctx, e.threadId, settingsOf(ctx, from.classId).contextMessages, new Date(e.at.getTime() - 1)),
    ...(from.studentId === undefined ? {} : { studentId: from.studentId }),
    what,
    at: e.at,
    sourceKey: `watch:${e.msgId}`,
  });
  ctx.db.prepare("UPDATE f_handoff_waiting SET state = 'handed', closed_at = ?, case_n = ? WHERE msg_id = ? AND state = 'waiting'").run(ctx.clock.now().toISOString(), h.n, e.msgId);
}

/**
 * Every minute: a waiting message someone replied to is closed; one left without a reply for `watchAfterMinutes` of
 * working time is handed to a person; handed-off questions nobody answered go to the management once. Nothing is handed
 * off outside the working hours of the class's GV.
 */
export function tick(ctx: Ctx): void {
  const now = ctx.clock.now();
  const waiting = ctx.db.prepare("SELECT * FROM f_handoff_waiting WHERE state = 'waiting' ORDER BY at, msg_id").all() as WaitingRow[];
  for (const r of waiting) {
    if (replied(ctx, r)) {
      ctx.db.prepare("UPDATE f_handoff_waiting SET state = 'answered', closed_at = ? WHERE msg_id = ? AND state = 'waiting'").run(now.toISOString(), r.msg_id);
      continue;
    }
    const hours = classHours(ctx, r.class_id);
    if (!inWorkingHours(now, hours)) continue;
    const s = settingsOf(ctx, r.class_id);
    if (workingMinutesBetween(new Date(r.at), now, hours) < s.watchAfterMinutes) continue;
    handWaiting(ctx, r, s);
  }
  escalateDue(ctx, (classId) => settingsOf(ctx, classId).escalateAfterMinutes);
  absentBeforeLesson(ctx);
}

const ABSENT_BEFORE_MS = 15 * 60_000;
/** An absence without a day named is for a lesson this close after it. */
const UNDATED_MS = 2 * 86_400_000;

/** A quarter of an hour before a lesson the class's teachers read once more which families said their child is away, in the family's own words. */
function absentBeforeLesson(ctx: Ctx): void {
  const now = ctx.clock.now();
  for (const c of ctx.pack.classes.list()) {
    for (const s of ctx.pack.calendar.list(c.id, now, new Date(now.getTime() + ABSENT_BEFORE_MS), { status: ["planned"] })) {
      if (s.startAt.getTime() <= now.getTime()) continue;
      const away = new Map<string, string>();
      for (const n of ctx.pack.notices.since(new Date(s.startAt.getTime() - 30 * 86_400_000))) {
        if (n.kind !== "absence" || n.classId !== c.id || n.studentId === undefined) continue;
        const forToday = n.days !== undefined ? n.days.from <= s.date && s.date <= n.days.to : s.startAt.getTime() - n.at.getTime() <= UNDATED_MS;
        if (forToday) away.set(n.studentId, `- ${ctx.pack.students.get(n.studentId)?.name ?? "?"}: “${n.text.replace(/\s+/gu, " ").slice(0, 160)}” (${whenOf(n.at)})`);
      }
      if (away.size === 0) continue;
      const lines = [...away.values()].join("\n");
      tellTeachers(ctx, { key: `${FEATURE_ID}:absent:${s.id}`, classId: c.id, text: { vi: `Buổi học lớp ${c.id} sắp tới có ${away.size} bạn xin nghỉ ạ:\n${lines}`, en: `Away from the coming lesson of ${c.id}: ${away.size}\n${lines}` } });
    }
  }
}

// --- what is waiting (watch.unanswered, the morning message) ---------------------------------------------------------------------

/** What they wrote, when it is kept. */
const quoted = (text: string | null | undefined): string => (text ? `: “${text.replace(/\s+/gu, " ").slice(0, 160)}”` : "");

/** Lines about the family messages still waiting for a person, for the classes in `classIds` (all when undefined). */
export function unansweredLines(ctx: Ctx, classIds: Set<string> | undefined): Bi[] {
  const now = ctx.clock.now();
  const wanted = (classId: string): boolean => classIds === undefined || classIds.has(classId);
  const lines: Bi[] = [];
  const waiting = ctx.db.prepare("SELECT * FROM f_handoff_waiting WHERE state = 'waiting' ORDER BY at, msg_id").all() as WaitingRow[];
  for (const r of waiting) {
    if (!wanted(r.class_id)) continue;
    const where = whereOf(ctx, r.thread_id, r.class_id, r.student_id ?? undefined);
    const mins = workingMinutesBetween(new Date(r.at), now, classHours(ctx, r.class_id));
    const said = ctx.db.prepare("SELECT sender_name AS name, text FROM messages WHERE thread_id = ? AND msg_id = ?").get(r.thread_id, r.msg_id) as { name: string | null; text: string | null } | undefined;
    const who = said?.name ? ` (${said.name})` : "";
    lines.push({
      vi: `${where.vi}${who}: tin lúc ${whenOf(new Date(r.at))}, chưa ai trả lời (${mins} phút làm việc)${quoted(said?.text)}`,
      en: `${where.en}${who}: message at ${whenOf(new Date(r.at))}, no reply yet (${mins} working minutes)${quoted(said?.text)}`,
    });
  }
  type CaseRow = { n: number; thread_id: string; class_id: string; student_id: string | null; asked_at: string; escalated_at: string | null; text: string | null };
  const open = ctx.db.prepare("SELECT n, thread_id, class_id, student_id, asked_at, escalated_at, text FROM f_handoff_cases WHERE state = 'open' ORDER BY n").all() as CaseRow[];
  for (const c of open) {
    if (!wanted(c.class_id)) continue;
    const where = whereOf(ctx, c.thread_id, c.class_id, c.student_id ?? undefined);
    const passed = c.escalated_at !== null;
    lines.push({
      vi: `${where.vi}: ${codeOf(c.n)} đã hỏi lúc ${whenOf(new Date(c.asked_at))}, chưa có câu trả lời${passed ? ", đã chuyển ban quản lý" : ""}${quoted(c.text)}`,
      en: `${where.en}: ${codeOf(c.n)} asked at ${whenOf(new Date(c.asked_at))}, not answered yet${passed ? ", passed to the management" : ""}${quoted(c.text)}`,
    });
  }
  return lines;
}
