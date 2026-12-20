import { biText, foldVi, type Bi, type FeatureCtx, type IncomingEvent } from "@linglot/core";
import { vnDay } from "../../src/domain/calendar.js";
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
import type { HandoffSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "handoff";

/** Groups the watch follows: a class main group and a family's private or 1-1 group, confirmed by a person (M23). */
const WATCHED_KINDS = new Set(["main", "private", "one_to_one"]);
const FAMILY_KINDS = new Set(["private", "one_to_one"]);

/** What a handed-off message is, for the person asked. */
export const WHAT = {
  watch: { vi: "Tin của gia đình chưa ai trả lời", en: "A family's message nobody answered" },
  question: { vi: "Câu hỏi của gia đình", en: "A family's question" },
  extension: { vi: "Gia đình xin gia hạn nộp bài", en: "The family asks for more time for homework" },
  dispute: {
    vi: "Gia đình không đồng ý với điều Vinh ghi nhận (nói đã nộp bài mà vẫn bị ghi thiếu, hoặc bài chấm có câu chấm sai)",
    en: "The family disagrees with what Vinh recorded (work handed in but marked missing, or an item they think was graded wrong)",
  },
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

const STAFF_ROLES = new Set(["admin", "bql", "chuyen_mon", "gv", "ta", "staff"]);
const isStaff = (ctx: Ctx, zaloId: string, classId: string): boolean =>
  ctx.directory.rolesOf(zaloId).some((r) => STAFF_ROLES.has(r.role)) || ctx.pack.people.isStaffOf(zaloId, classId);

/** A family member's question in a confirmed family or class group: the watch starts. Its text is not kept here. */
export function onMessage(ctx: Ctx, e: IncomingEvent): void {
  const g = ctx.directory.group(e.threadId);
  if (!g?.active || !g.confirmed || g.classId === undefined || !WATCHED_KINDS.has(g.kind)) return;
  if (isStaff(ctx, e.senderId, g.classId)) return;
  if (e.text === undefined || !needsAnswer(e.text)) return;
  const studentId = FAMILY_KINDS.has(g.kind) ? ctx.pack.families.childOf(e.threadId)?.studentId : undefined;
  ctx.db
    .prepare("INSERT OR IGNORE INTO f_handoff_waiting (msg_id, thread_id, class_id, student_id, sender_id, at, state) VALUES (?, ?, ?, ?, ?, ?, 'waiting')")
    .run(e.msgId, e.threadId, g.classId, studentId ?? null, e.senderId, e.at.toISOString());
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
         WHERE o.thread_id = ? AND o.purpose = 'message' AND o.state IN ('queued', 'sending', 'sent') AND NOT (o.feature = ? AND o.idempotency_key LIKE 'handoff:holding:%') AND o.created_at >= ?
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
  const text = (ctx.db.prepare("SELECT text FROM messages WHERE msg_id = ?").get(r.msg_id) as { text: string | null } | undefined)?.text ?? undefined;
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
}

// --- what is waiting (watch.unanswered, the morning message) ---------------------------------------------------------------------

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
    lines.push({
      vi: `${where.vi}: tin lúc ${whenOf(new Date(r.at))}, chưa ai trả lời (${mins} phút làm việc)`,
      en: `${where.en}: message at ${whenOf(new Date(r.at))}, no reply yet (${mins} working minutes)`,
    });
  }
  const open = ctx.db.prepare("SELECT n, thread_id, class_id, student_id, asked_at, escalated_at FROM f_handoff_cases WHERE state = 'open' ORDER BY n").all() as {
    n: number;
    thread_id: string;
    class_id: string;
    student_id: string | null;
    asked_at: string;
    escalated_at: string | null;
  }[];
  for (const c of open) {
    if (!wanted(c.class_id)) continue;
    const where = whereOf(ctx, c.thread_id, c.class_id, c.student_id ?? undefined);
    const passed = c.escalated_at !== null;
    lines.push({
      vi: `${where.vi}: ${codeOf(c.n)} đã hỏi lúc ${whenOf(new Date(c.asked_at))}, chưa có câu trả lời${passed ? ", đã chuyển ban quản lý" : ""}`,
      en: `${where.en}: ${codeOf(c.n)} asked at ${whenOf(new Date(c.asked_at))}, not answered yet${passed ? ", passed to the management" : ""}`,
    });
  }
  return lines;
}

// --- leads (strangers by direct message) ---------------------------------------------------------------------------------------

const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|vn|net|org|info|xyz|me|io)\b)/iu;

/** True when nobody knows the person: no role, and no place in any group the bot knows. */
function stranger(ctx: Ctx, zaloId: string): boolean {
  if (ctx.directory.rolesOf(zaloId).length > 0) return false;
  return ctx.db.prepare("SELECT 1 FROM dir_members WHERE person_zalo_id = ? LIMIT 1").get(zaloId) === undefined;
}

/**
 * lead.notice (scenarios §7): a stranger's direct message is recorded and the management is alerted; in working hours the
 * stranger gets one line, once. Links and adverts are left alone. Off while `handoff.leads` is off (Q-12).
 */
export function onLead(ctx: Ctx, e: IncomingEvent): void {
  if (!settingsOf(ctx).leads) return;
  const text = e.text?.trim() ?? "";
  if (text === "" || LINK.test(text) || !stranger(ctx, e.senderId)) return;
  const now = ctx.clock.now();
  ctx.db.prepare("INSERT OR IGNORE INTO f_handoff_leads (person_id, first_at) VALUES (?, ?)").run(e.senderId, now.toISOString());
  ctx.pack.notices.add({ kind: "lead", threadId: e.threadId, senderId: e.senderId, text, at: now, sourceMsgId: e.msgId });
  const name = e.senderName.trim() === "" ? "?" : e.senderName.trim();
  const cut = text.length > 300 ? `${text.slice(0, 299)}…` : text;
  ctx.pack.alert({
    level: "warn",
    key: `handoff:lead:${e.senderId}:${vnDay(now)}`,
    titleVi: "Khách mới hỏi qua tin nhắn riêng",
    detailVi: `${name} (chưa có trong danh sách) nhắn riêng cho tài khoản lúc ${whenOf(now)}: “${cut}”. Nhờ người tư vấn liên hệ lại.`,
    titleEn: "A new enquiry by direct message",
    detailEn: `${name} (not on any list) wrote to the account at ${whenOf(now)}: “${cut}”. Please have an adviser get back to them.`,
  });
  if (!inWorkingHours(now, ctx.pack.people.hours(""))) return;
  // Told once per person: marked before the send.
  const first = ctx.db.prepare("UPDATE f_handoff_leads SET told = 1 WHERE person_id = ? AND told = 0").run(e.senderId).changes;
  if (first === 0) return;
  ctx.send({ threadId: e.threadId, threadKind: "user", ...biText(ctx.templates.both("lead", {})) }, { idempotencyKey: `handoff:lead:${e.senderId}`, priority: 1 });
}
