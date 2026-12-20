import { biText, cutOriginal, foldVi, type IncomingEvent, type Observer } from "@linglot/core";
import { correct } from "./actions.js";
import { vnDay } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { byPersonOf, FEATURE_ID, markByPerson, modeOf, onPostSent, POST_KEY_PREFIX, statsDay, statsTimes, statsWeekAt, type Ctx, type StatKind } from "./engine.js";
import type { WeeklyStatsSettings } from "./settings.js";
import { DEFAULT_THRESHOLDS, matchStudent, type RosterName } from "../../src/matching.js";

/** The active class whose main group (its 1-1 group for a 1-1 class) this text was posted in by a staff member of the class. */
function staffClassOf(ctx: Ctx, e: IncomingEvent): ClassRecord | undefined {
  if (e.kind !== "message" || e.threadKind !== "group" || e.fromSelf === true || !e.text) return undefined;
  const g = ctx.directory.group(e.threadId);
  if (!g?.active || g.classId === undefined) return undefined;
  const cls = ctx.pack.classes.get(g.classId);
  if (!cls || cls.status !== "active" || g.kind !== (cls.kind === "one_to_one" ? "one_to_one" : "main")) return undefined;
  return ctx.pack.people.isStaffOf(e.senderId, cls.id) ? cls : undefined;
}

const STATS_WORDS = /\bthong ke\b|\bweekly stats\b|\bhomework stats\b/u;

/** A score or level a stats row carries: 9.5, 18/20, a level of the scales, or ✅ / ❌. */
const SCORE = /\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?|\b(?:rat tot|hoan thanh|chua hoan thanh|chua nop|da nop|day du|so sai|cau tha|excellent|complete|missing)\b|✅|❌/u;
/** "1. Lê An: …", "Lê An - …", "Lê An | …", "Lê An<tab>…": a name, then a separator, then the cells. */
const ROW = /^\s*(?:\d+\s*[.)]\s*)?(?<name>[^\d\s:|\t–-][^:|\t–]*?)(?:\s[-–]\s|[:|\t])(?<cells>.*)$/u;
/** A longer line is no student's row (and is never matched). */
const MAX_ROW_CHARS = 400;

const tokens = (s: string): string[] => foldVi(s).split(/[^\p{L}\p{N}]+/u).filter((t) => t !== "");

/** The student of the roster a row's name is: a close match of the full name, or the end of exactly one student's name ("An", "Đức Minh"). */
function rosterStudent(name: string, roster: RosterName[]): string | undefined {
  const m = matchStudent(name, roster);
  if (m.id !== undefined && m.score >= DEFAULT_THRESHOLDS.apply) return m.id;
  const typed = tokens(name);
  if (typed.length === 0) return undefined;
  const tails = roster.filter((r) => {
    const full = tokens(r.name);
    return typed.length <= full.length && typed.every((t, i) => full[full.length - typed.length + i] === t);
  });
  return tails.length === 1 ? tails[0]?.id : undefined;
}

/**
 * The week's stats table: the words "thống kê" (not the Friday "thống kê tạm thời"), "weekly stats" or "homework stats", and
 * at least `minRows` lines after them that read as a student's row (a name, a separator, a score or level). With `roster`,
 * each row must name a different student of the class: the evidence that a person really posted the table. A line that only
 * talks about the stats ("cô đang duyệt thống kê", "đã gửi thống kê rồi") is not the table.
 */
export function looksLikeStats(text: string, minRows = 2, roster?: RosterName[]): boolean {
  const lines = text.split(/\r?\n/u).map((l) => foldVi(l));
  const head = lines.findIndex((l) => STATS_WORDS.test(l));
  if (head < 0 || lines.some((l) => /\bthong ke tam thoi\b/u.test(l))) return false;
  const students = new Set<string>();
  let rows = 0;
  for (const l of lines.slice(head + 1)) {
    if (l.length > MAX_ROW_CHARS) continue;
    const g = ROW.exec(l)?.groups;
    if (g?.cells === undefined || !SCORE.test(g.cells)) continue;
    rows++;
    if (roster) {
      const id = rosterStudent(g.name ?? "", roster);
      if (id !== undefined) students.add(id);
    }
  }
  return (roster ? students.size : rows) >= Math.max(1, minRows);
}

/**
 * A staff member of the class (a human TA, the GV, the management) posted last week's stats table in its main group on the
 * Monday, before 12:00: the bot then never posts its own (its waiting approval posts nothing), no reminder or BQL question goes
 * out, and no fact is recorded. BQL is told at once that the bot stood down and who posted, so a misread message never loses
 * the week silently. Text may be in any Unicode form or without diacritics.
 */
export function onGroupText(ctx: Ctx, e: IncomingEvent): void {
  if (modeOf(ctx) === "off") return;
  const cls = staffClassOf(ctx, e);
  // A 1-1 class has one student, so one row is the whole table; a group class needs two.
  if (!cls || e.kind !== "message" || !e.text) return;
  // Evidence, not words: the header and rows naming students of this class (one row for a 1-1 class, two for a group).
  const roster = ctx.pack.students.list(cls.id).map((s) => ({ id: s.id, name: s.name }));
  if (!looksLikeStats(e.text, cls.kind === "one_to_one" ? 1 : 2, roster)) return;
  const week = statsWeekAt(e.at);
  const set = ctx.settings.get<WeeklyStatsSettings>(cls.id);
  const { deadline } = statsTimes(set, week);
  // Only on the Monday the stats are due, before the deadline.
  if (vnDay(e.at) !== statsDay(week) || e.at.getTime() >= deadline.getTime()) return;
  const row = ctx.db.prepare("SELECT status FROM f_weekly_stats_rounds WHERE class_id = ? AND iso_week = ?").get(cls.id, week) as { status: string } | undefined;
  if (row?.status === "posted") return;
  if (byPersonOf(ctx, cls.id, week) !== undefined) return;
  markByPerson(ctx, cls.id, week, e.senderId, e.at);
  const name = e.senderName.trim() === "" ? e.senderId : e.senderName.trim();
  ctx.pack.alert({
    level: "warn",
    key: `stats-by-person:${cls.id}:${week}`,
    titleVi: `Thống kê bài tập lớp ${cls.id} được coi là ${name} đã tự đăng`,
    detailVi: `${name} đăng một bảng thống kê trong nhóm chính của lớp ${cls.id} sáng thứ 2, nên Linglot không đăng thống kê tuần này, không nhắc giáo viên và không hỏi ban quản lý. Nếu đó không phải bảng thống kê, nhờ trợ giảng hoặc ban quản lý đăng thống kê bằng tay.`,
    titleEn: `The homework stats of class ${cls.id} are treated as posted by ${name}`,
    detailEn: `${name} posted a stats table in the main group of class ${cls.id} on Monday morning, so Linglot does not post this week's stats, remind the GV or ask the management. If it was not the stats table, ask the TA or the management to post the stats by hand.`,
  });
}

/** Stats still queued after 12:00 (the bot or Zalo was down) are cancelled before they are sent, and BQL is told. */
export function onSendLate(ctx: Ctx, e: { outboxId: string }): void {
  const row = ctx.db.prepare("SELECT feature, idempotency_key AS key, state FROM outbox WHERE id = ?").get(e.outboxId) as { feature: string; key: string; state: string } | undefined;
  if (row?.feature !== FEATURE_ID || row.state !== "queued" || !row.key.startsWith(POST_KEY_PREFIX)) return;
  if (!ctx.pack.cancelQueued(e.outboxId, FEATURE_ID, "past the Monday deadline: not posted")) return;
  const [classId, week] = row.key.slice(POST_KEY_PREFIX.length).replace(/#\d+$/u, "").split(":") as [string, string];
  ctx.db.prepare("UPDATE f_weekly_stats_rounds SET status = 'skipped' WHERE class_id = ? AND iso_week = ?").run(classId, week);
  ctx.pack.alert({
    level: "warn",
    key: `stats-late:${classId}:${week}`,
    titleVi: `Thống kê bài tập lớp ${classId} quá hạn đăng nên bị huỷ`,
    detailVi: `Tin đăng thống kê bài tập của lớp ${classId} còn nằm trong hàng đợi sau 12:00 thứ 2 (bot hoặc kết nối Zalo bị gián đoạn), nên Linglot không gửi nữa. Nhờ trợ giảng hoặc ban quản lý đăng bằng tay nếu cần.`,
    titleEn: `The homework stats of class ${classId} missed their deadline and were dropped`,
    detailEn: `The homework stats post of class ${classId} was still queued after 12:00 on Monday (the bot or the Zalo connection was down), so Linglot did not send it. Ask the TA or the management to post it by hand if needed.`,
  });
}

// --- the GV's correction in a direct message ------------------------------------------------------------------------------

const CLS = String.raw`[abc][12]\.\d+|ie\s?\d+`;
/**
 * The correction the approval text asks for, in the direct message where the approval is, as a reply to it or with its
 * code ("#A4 sửa K12 của An thành Hoàn thành", which the approval keeps as a note) or alone; "B2.2: sửa …" for a GV with two
 * classes waiting. Folded text. The form that names "lớp <class>" is the `stats.correct`
 * command (for the staff group and the control room); a direct message with it gets the usual answer for class commands.
 */
const DM_CORRECTION = new RegExp(
  String.raw`^\s*(?:#a\d+\s*[:：-]?\s*)?(?:(?<cls>${CLS})\s*[:：]\s*)?sua\s+(?:diem\s+|cot\s+)?(?<kind>workbook|wb|(?:ta\s?)?k\s?12|shadowing|shadow|tom tat|summary|vo ghi|vo|notebook)\s+(?:cua\s+)?(?:ban\s+|em\s+)?(?<student>.+?)\s+(?:thanh|la|=)\s+(?<value>.+?)(?:\s*#a\d+)?[\s.!]*$`,
  "d",
);

function kindOf(k: string): StatKind {
  if (/k\s?12/u.test(k)) return "k12";
  if (k.startsWith("shadow")) return "shadowing";
  if (k === "tom tat" || k === "summary") return "summary";
  if (k === "vo ghi" || k === "vo" || k === "notebook") return "notebook";
  return "workbook";
}

/** The group's text cut out of the original words (diacritics kept). */
function cut(m: RegExpExecArray, original: string, name: string): string {
  const idx = m.indices;
  const span = idx?.groups?.[name];
  if (!idx || !span) return "";
  const i = idx.findIndex((x, k) => k > 0 && x !== undefined && x[0] === span[0] && x[1] === span[1]);
  return i > 0 ? cutOriginal(m, original, i) : "";
}

/** The classes whose stats wait for this GV's approval now. */
function waitingFor(ctx: Ctx, gv: string, now: Date): string[] {
  const rows = ctx.db.prepare("SELECT class_id, iso_week, args_json FROM f_weekly_stats_rounds WHERE status = 'drafting' AND asked_at IS NOT NULL").all() as { class_id: string; iso_week: string; args_json: string }[];
  return rows
    .filter((r) => (JSON.parse(r.args_json) as { gvId?: string }).gvId === gv && now.getTime() < statsTimes(ctx.settings.get<WeeklyStatsSettings>(r.class_id), r.iso_week).deadline.getTime())
    .map((r) => r.class_id);
}

/**
 * Applies a GV's correction written in their direct message (`text`, the original words) to the stats waiting for them, and
 * answers there (`key` makes the answer once). False when the text is not a correction or nothing waits for this person.
 */
async function applyDmCorrection(ctx: Ctx, by: string, text: string, key: string, at: Date): Promise<boolean> {
  const folded = foldVi(text);
  if (/\blop\s+(?:[abc][12]\.\d+|ie\s?\d+)\b/u.test(folded)) return false;
  const m = DM_CORRECTION.exec(folded);
  if (!m?.groups) return false;
  const open = waitingFor(ctx, by, at);
  if (open.length === 0) return false;
  const named = m.groups.cls === undefined ? undefined : m.groups.cls.toUpperCase().replace(/\s+/gu, "");
  const classId = named !== undefined ? open.find((c) => c === named) : open.length === 1 ? open[0] : undefined;
  const reply = (b: { vi: string; en: string }): void => {
    ctx.send({ threadId: by, threadKind: "user", ...biText(b) }, { priority: 1, idempotencyKey: `${FEATURE_ID}:correct-dm:${by}:${key}` });
  };
  if (classId === undefined) {
    reply({
      vi: `{{You}} đang có thống kê của ${open.join(", ")} chờ duyệt. {{You}} ghi mã lớp ở đầu tin, ví dụ “${open[0] ?? ""}: sửa K12 của An thành Hoàn thành”; {{me}} chưa sửa gì.`,
      en: `You have stats of ${open.join(", ")} waiting. Put the class first, e.g. “${open[0] ?? ""}: sửa K12 của An thành Hoàn thành”; nothing was changed.`,
    });
    return true;
  }
  const student = cut(m, text, "student");
  const value = cut(m, text, "value");
  if (student === "" || value === "") return false;
  reply(await correct(ctx, { classId, student, kind: kindOf(m.groups.kind ?? ""), value }, false));
  return true;
}

/** A GV's correction written alone in the direct message (no code, no reply to the approval): applied at once. */
export async function onCorrectionMessage(ctx: Ctx, e: IncomingEvent): Promise<void> {
  const mode = modeOf(ctx);
  if (mode === "off" || mode === "shadow") return;
  if (e.kind !== "message" || e.threadKind !== "user" || e.fromSelf === true || !e.text) return;
  await applyDmCorrection(ctx, e.senderId, e.text, `msg:${e.msgId}`, e.at);
}

/**
 * Once a minute: what the GV wrote to the waiting approval with its code or as a reply to it ("#A4 sửa K12 của An thành
 * Hoàn thành"): the approval keeps such text as a note (it is not a yes or no); each new note that is a correction is applied.
 */
export async function readNotes(ctx: Ctx): Promise<void> {
  const mode = modeOf(ctx);
  if (mode === "off" || mode === "shadow") return;
  const rounds = ctx.db.prepare("SELECT class_id, iso_week, nonce, ask_id, notes_read FROM f_weekly_stats_rounds WHERE status = 'drafting' AND ask_id IS NOT NULL").all() as {
    class_id: string;
    iso_week: string;
    nonce: string;
    ask_id: string;
    notes_read: number;
  }[];
  for (const r of rounds) {
    const ask = ctx.db.prepare("SELECT notes_json FROM asks WHERE id = ?").get(r.ask_id) as { notes_json: string } | undefined;
    const notes = ask ? (JSON.parse(ask.notes_json) as { at: string; by: string; text: string }[]) : [];
    if (notes.length <= r.notes_read) continue;
    // Read once: marked before they are applied, so a failing note is never applied twice.
    ctx.db.prepare("UPDATE f_weekly_stats_rounds SET notes_read = ? WHERE class_id = ? AND iso_week = ? AND nonce = ?").run(notes.length, r.class_id, r.iso_week, r.nonce);
    for (let i = r.notes_read; i < notes.length; i++) {
      const n = notes[i];
      if (!n || typeof n.text !== "string") continue;
      try {
        await applyDmCorrection(ctx, n.by, n.text, `note:${r.ask_id}:${i}`, ctx.clock.now());
      } catch (err) {
        ctx.log.warn({ classId: r.class_id, week: r.iso_week, err: err instanceof Error ? err.message : String(err) }, "a correction note was not applied");
      }
    }
  }
}

export const weeklyStatsObservers: Observer[] = [
  {
    // The table reached the main group: now the praise and stats.posted (never for a table that was dropped).
    id: "stats-sent",
    on: "send.done",
    handle(c, e: { outboxId: string }) {
      onPostSent(c as Ctx, e.outboxId);
      return Promise.resolve();
    },
  },
  {
    id: "stats-late",
    on: "send.late",
    handle(c, e: { outboxId: string }) {
      onSendLate(c as Ctx, e);
      return Promise.resolve();
    },
  },
  {
    // The GV's correction of the waiting stats, in the direct message where the approval is.
    id: "stats-correction",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "user" && typeof e.text === "string",
    handle(c, e: IncomingEvent) {
      return onCorrectionMessage(c as Ctx, e);
    },
  },
  {
    id: "stats-by-person",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "group" && typeof e.text === "string",
    handle(c, e: IncomingEvent) {
      onGroupText(c as Ctx, e);
      return Promise.resolve();
    },
  },
];
