import { biText, foldVi, type AttachmentRef, type IncomingEvent, type Observer } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import type { LinglotEvents } from "../../src/domain/events.js";
import { isStatKind } from "../../src/domain/stats-table.js";
import { DEFAULT_THRESHOLDS, matchStudent, type RosterName } from "../../src/matching.js";
import { saysStats, showsResults, staffPostOf } from "../../src/stats.js";
import { applyEdit, CLS, parseEdit, waitingRound } from "./edits.js";
import { byPersonOf, FEATURE_ID, lookAgain, markByPerson, modeOf, onPostSent, onPostUnseen, POST_KEY_PREFIX, roundOf, settingsOf, statsTimes, weekPostedAt, writeSoon, type Ctx } from "./engine.js";

// --- a table somebody posted ---------------------------------------------------------------------------------------------------

const STATS_WORDS = /\bthong ke\b|\bweekly stats\b|\bhomework stats\b/u;

/** A score or level a stats row carries: 9.5, 18/20, a level of the scales, or ✅ / ❌. */
const SCORE = /\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?|\b(?:rat tot|hoan thanh|chua hoan thanh|chua nop|chua lam|da nop|khong dat|tot|kha|dat|day du|so sai|cau tha|excellent|complete|missing)\b|✅|❌/u;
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

/** The week whose table a post at `at` may be, until the teachers are no longer asked for it. */
function dueWeek(ctx: Ctx, classId: string, at: Date): string | undefined {
  const week = weekPostedAt(at);
  if (at.getTime() >= statsTimes(settingsOf(ctx, classId), week).end.getTime()) return undefined;
  return roundOf(ctx, classId, week)?.status !== "posted" && byPersonOf(ctx, classId, week) === undefined ? week : undefined;
}

/**
 * A staff member of the class posted in its main group while last week's table is due. A typed table counts at once: the header
 * and rows naming students of this class (one for a 1-1 class, two for a group). A picture is kept for the tick to look at.
 */
export function onGroupPost(ctx: Ctx, e: IncomingEvent): void {
  if (modeOf(ctx) === "off") return;
  const cls = staffPostOf(ctx, e);
  if (!cls || e.kind !== "message") return;
  const week = dueWeek(ctx, cls.id, e.at);
  if (week === undefined) return;
  const roster = ctx.pack.students.list(cls.id).map((s) => ({ id: s.id, name: s.name }));
  if (looksLikeStats(e.text ?? "", cls.kind === "one_to_one" ? 1 : 2, roster)) {
    markByPerson(ctx, cls.id, week, e.senderId, e.at, e.senderName.trim() || e.senderId);
    return;
  }
  const photos = e.attachments.filter((a) => a.kind === "photo");
  if (photos.length === 0) return;
  ctx.db
    .prepare("INSERT INTO f_weekly_stats_pictures (msg_id, class_id, iso_week, sender_id, sender_name, caption, attachments_json, state, at) VALUES (?, ?, ?, ?, ?, ?, ?, 'new', ?) ON CONFLICT DO NOTHING")
    .run(e.msgId, cls.id, week, e.senderId, e.senderName.trim(), (e.text ?? "").slice(0, 500), JSON.stringify(photos), e.at.toISOString());
}

type PictureRow = { msg_id: string; class_id: string; iso_week: string; sender_id: string; sender_name: string; caption: string; attachments_json: string; at: string };

/**
 * Looks at the pictures teachers posted, oldest first, at most `pictureReads` per class and week. One that shows the results of
 * students of this class is the table. When nothing can be read (no AI), the sender's own words "thống kê" decide.
 */
export async function readPictures(ctx: Ctx): Promise<void> {
  if (modeOf(ctx) === "off") return;
  const rows = ctx.db.prepare("SELECT * FROM f_weekly_stats_pictures WHERE state = 'new' ORDER BY at LIMIT 5").all() as PictureRow[];
  for (const r of rows) {
    const end = (state: string): void => void ctx.db.prepare("UPDATE f_weekly_stats_pictures SET state = ? WHERE msg_id = ?").run(state, r.msg_id);
    const at = new Date(r.at);
    const looked = (ctx.db.prepare("SELECT COUNT(*) AS n FROM f_weekly_stats_pictures WHERE class_id = ? AND iso_week = ? AND state NOT IN ('new', 'left')").get(r.class_id, r.iso_week) as { n: number }).n;
    if (dueWeek(ctx, r.class_id, at) !== r.iso_week || (looked >= settingsOf(ctx, r.class_id).pictureReads && !saysStats(r.caption))) {
      end("left");
      continue;
    }
    // Looked at once: whatever happens next, the picture is not sent to the AI again.
    end("unread");
    try {
      const seen = await showsResults(ctx, r.class_id, JSON.parse(r.attachments_json) as AttachmentRef[]);
      if (seen !== undefined) end(seen ? "table" : "other");
      if (seen ?? saysStats(r.caption)) markByPerson(ctx, r.class_id, r.iso_week, r.sender_id, at, r.sender_name || r.sender_id);
    } catch (err) {
      ctx.log.warn({ classId: r.class_id, err: msgOf(err) }, "a picture in the main group could not be checked for the week's table");
    }
  }
}

/** A post still queued after 22:00 (the bot or Zalo was down) is cancelled before it is sent, and the management is told. */
export function onSendLate(ctx: Ctx, e: { outboxId: string }): void {
  const row = ctx.db.prepare("SELECT feature, idempotency_key AS key, state FROM outbox WHERE id = ?").get(e.outboxId) as { feature: string; key: string; state: string } | undefined;
  if (row?.feature !== FEATURE_ID || row.state !== "queued") return;
  // Any other message of this feature (a reminder before 11:00, a private note) is simply no use any more.
  if (!ctx.pack.cancelQueued(e.outboxId, FEATURE_ID, "past its time: not sent") || !row.key.startsWith(POST_KEY_PREFIX)) return;
  const [classId, week] = row.key.slice(POST_KEY_PREFIX.length).replace(/#\d+$/u, "").split(":") as [string, string];
  ctx.db.prepare("UPDATE f_weekly_stats_rounds SET status = 'skipped' WHERE class_id = ? AND iso_week = ?").run(classId, week);
  ctx.pack.alert({
    level: "warn",
    key: `stats-late:${classId}:${week}`,
    titleVi: `Thống kê bài tập lớp ${classId} quá giờ đăng nên bị bỏ`,
    detailVi: `Bảng thống kê của lớp ${classId} đã duyệt nhưng còn nằm trong hàng đợi khi quá giờ (bot hoặc Zalo bị gián đoạn), nên Vinh không gửi nữa. Nhờ thầy cô đăng bảng giúp nếu cần.`,
    titleEn: `The homework stats of class ${classId} missed their time and were dropped`,
    detailEn: `The approved table of class ${classId} was still queued when its time passed (the bot or Zalo was down), so Vinh did not send it. Please ask the teachers to post it if needed.`,
  });
}

// --- "sửa …" ------------------------------------------------------------------------------------------------------------------

/** The classes whose table this person may change from here: the class of a teacher group, or every waiting class of theirs. */
function classesFor(ctx: Ctx, by: string, threadId: string | undefined): string[] {
  const g = threadId === undefined ? null : ctx.directory.group(threadId);
  const rows = ctx.db.prepare("SELECT DISTINCT class_id FROM f_weekly_stats_rounds WHERE status <> 'skipped'").all() as { class_id: string }[];
  return rows.map((r) => r.class_id).filter((id) => (g?.kind !== "teachers" || g.classId === id) && ctx.pack.people.isStaffOf(by, id) && waitingRound(ctx, id) !== undefined);
}

type Place = { threadId: string; threadKind: "group" | "user" };

/** Applies "sửa …" to the table waiting for this person. Nothing happens when the words are no such request, or nothing waits here. `key` makes the answer once. */
async function onEdit(ctx: Ctx, by: string, text: string, place: Place, key: string): Promise<void> {
  const folded = foldVi(text);
  if (!/^\s*(?:#a\d+\s*[:：-]?\s*)?(?:[a-z0-9. ]{2,8}[:：]\s*)?sua\b/u.test(folded)) return;
  // "… lớp B2.2 …" is the typed command stats.correct.
  if (new RegExp(String.raw`\blop\s+(?:${CLS})\b`, "u").test(folded)) return;
  const open = classesFor(ctx, by, place.threadKind === "group" ? place.threadId : undefined);
  if (open.length === 0) return;
  const reply = (b: { vi: string; en: string }): void => void ctx.send({ ...place, ...biText(b) }, { priority: 1, idempotencyKey: `${FEATURE_ID}:edit:${key}` });
  const read = parseEdit(text);
  if (!read) {
    // Ordinary talk may start with "sửa" too; only "sửa: …" is surely meant for the table.
    if (!/\bsua(?:\s+lai)?\s*[:：]/u.test(folded)) return;
    reply({
      vi: "{{Me}} chưa hiểu cần sửa gì trong bảng ạ. {{You}} ghi giúp {{me}} như “sửa Workbook của An thành 8,6”, “sửa: bỏ khen vở” hoặc “sửa: bỏ khen An” nhé.",
      en: "I did not understand what to change in the table. Please write it like “sửa Workbook của An thành 8,6”, “sửa: bỏ khen vở” (leave out the notebook) or “sửa: bỏ khen An” (do not praise An by name).",
    });
    return;
  }
  const classId = read.classId !== undefined ? open.find((c) => c === read.classId) : open.length === 1 ? open[0] : undefined;
  if (classId === undefined) {
    reply({
      vi: `Đang có bảng của ${open.join(", ")} sắp đăng. {{You}} ghi mã lớp ở đầu giúp {{me}}, ví dụ “${open[0] ?? ""}: sửa Workbook của An thành 8,6” nhé.`,
      en: `The tables of ${open.join(", ")} are waiting. Please put the class first, e.g. “${open[0] ?? ""}: sửa Workbook của An thành 8,6”.`,
    });
    return;
  }
  const out = await applyEdit(ctx, classId, read.edit, false, by);
  // In a group the new version, with what was changed, is the answer.
  if (!out.ok || place.threadKind === "user") reply(out.text);
}

/** "sửa …" written to Vinh alone, in a class's teacher group, or in the operations group. */
async function onEditMessage(ctx: Ctx, e: IncomingEvent): Promise<void> {
  const mode = modeOf(ctx);
  if (mode === "off" || mode === "shadow" || e.kind !== "message" || e.fromSelf === true || !e.text) return;
  if (e.threadKind === "group" && ctx.directory.group(e.threadId)?.kind !== "teachers" && e.threadId !== ctx.pack.pinned().controlGroupId) return;
  await onEdit(ctx, e.senderId, e.text, { threadId: e.threadId, threadKind: e.threadKind }, `msg:${e.msgId}`);
}

/**
 * Once a minute: what was written to the waiting approval with its code or as a reply to it ("#A4 sửa Workbook của An thành 9"):
 * the approval keeps such text as a note, since it is neither a yes nor a no; each new one that asks for a change is applied.
 */
export async function readNotes(ctx: Ctx): Promise<void> {
  const mode = modeOf(ctx);
  if (mode === "off" || mode === "shadow") return;
  const rounds = ctx.db.prepare("SELECT class_id, iso_week, ask_id, notes_read FROM f_weekly_stats_rounds WHERE status IN ('drafting', 'approved') AND ask_id IS NOT NULL").all() as { class_id: string; iso_week: string; ask_id: string; notes_read: number }[];
  for (const r of rounds) {
    const ask = ctx.db.prepare("SELECT notes_json FROM asks WHERE id = ?").get(r.ask_id) as { notes_json: string } | undefined;
    const notes = ask ? (JSON.parse(ask.notes_json) as { by: string; text: string }[]) : [];
    if (notes.length <= r.notes_read) continue;
    // Read once: marked before they are applied, so a failing note is never applied twice.
    ctx.db.prepare("UPDATE f_weekly_stats_rounds SET notes_read = ? WHERE class_id = ? AND iso_week = ?").run(notes.length, r.class_id, r.iso_week);
    for (const [i, n] of notes.entries()) {
      if (i < r.notes_read || typeof n.text !== "string") continue;
      try {
        const read = parseEdit(n.text);
        // The code already says which class it is about.
        const text = read && read.classId === undefined ? `${r.class_id}: ${n.text}` : n.text;
        await onEdit(ctx, n.by, text, { threadId: n.by, threadKind: "user" }, `note:${r.ask_id}:${i}`);
      } catch (err) {
        ctx.log.warn({ classId: r.class_id, week: r.iso_week, err: msgOf(err) }, "a correction note was not applied");
      }
    }
  }
}

/** A mark was stored or changed: the class's file is written again, and a table waiting for marks is looked at again. */
export function onScore(ctx: Ctx, e: LinglotEvents["score.recorded"]): void {
  if (modeOf(ctx) === "off" || !isStatKind(e.kind)) return;
  writeSoon(ctx, e.classId, e.isoWeek);
  lookAgain(ctx, e.classId, e.isoWeek);
}

function observer<E>(id: string, on: string, run: (ctx: Ctx, e: E) => unknown, filter?: (e: IncomingEvent) => boolean): Observer {
  return {
    id,
    on,
    ...(filter ? { filter } : {}),
    async handle(c, e) {
      await run(c as Ctx, e as E);
    },
  };
}

export const weeklyStatsObservers: Observer[] = [
  // The table reached the main group: now the private notes and stats.posted (never for a table that was dropped).
  observer("stats-sent", "send.done", (ctx, e: { outboxId: string }) => onPostSent(ctx, e.outboxId)),
  observer("stats-unseen", "send.skipped", onPostUnseen),
  observer("stats-late", "send.late", onSendLate),
  observer("stats-score", "score.recorded", onScore),
  observer("stats-handed-in", "submission.recorded", (ctx, e: LinglotEvents["submission.recorded"]) => {
    if (modeOf(ctx) !== "off") writeSoon(ctx, e.classId, e.isoWeek);
  }),
  observer("stats-moved", "submission.moved", (ctx, e: LinglotEvents["submission.moved"]) => {
    if (modeOf(ctx) !== "off") for (const week of e.isoWeeks) writeSoon(ctx, e.classId, week);
  }),
  observer("stats-edit", "message.received", onEditMessage, (e) => e.kind === "message" && typeof e.text === "string"),
  observer("stats-by-person", "message.received", onGroupPost, (e) => e.kind === "message" && e.threadKind === "group"),
  // The weekly check knows every post of the main groups, also one made while a post of his own only seemed to be there.
  observer("stats-seen-there", "results.seen", (ctx, e: LinglotEvents["results.seen"]) => {
    if (modeOf(ctx) !== "off" && dueWeek(ctx, e.classId, e.at) === e.isoWeek) markByPerson(ctx, e.classId, e.isoWeek, e.by, e.at, ctx.pack.people.nameOf(e.by));
  }),
];
