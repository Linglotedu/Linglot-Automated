import { foldVi, isoWeekVn, vnParts, type IncomingEvent, type Observer } from "@linglot/core";
import { addDays, vnDay } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import {
  atTime,
  deadlineKey,
  FEATURE_ID,
  isNewFor,
  ledgerOf,
  modeOf,
  soonKey,
  tomorrowKey,
  type Ctx,
} from "./engine.js";
import type { RemindersSettings } from "./settings.js";

/** The active class whose main group (its 1-1 group for a 1-1 class) this text was posted in by a staff member of the class. */
function staffClassOf(ctx: Ctx, e: IncomingEvent): ClassRecord | undefined {
  if (e.kind !== "message" || e.threadKind !== "group" || e.fromSelf === true || !e.text) return undefined;
  const g = ctx.directory.group(e.threadId);
  if (!g?.active || g.classId === undefined) return undefined;
  const cls = ctx.pack.classes.get(g.classId);
  if (!cls || cls.status !== "active" || g.kind !== (cls.kind === "one_to_one" ? "one_to_one" : "main")) return undefined;
  return ctx.pack.people.isStaffOf(e.senderId, cls.id) ? cls : undefined;
}

/** Records that a person did the step: the ledger never runs it, and an action already waiting for approval posts nothing. */
function markByPerson(ctx: Ctx, key: string, by: string, at: Date): void {
  ledgerOf(ctx).markByPerson(key, by, at);
  ctx.db.prepare('INSERT INTO f_reminders_by_person ("key", "by", at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').run(key, by, at.toISOString());
}

/** "20h", "8h", "20:00", "20 giờ" and "20h30" for 20:30, on folded text; "18h" is not "8h" and "20h30" is not 20:00. */
export function mentionsTime(folded: string, hh: number, mm: number): boolean {
  const minutes = mm === 0 ? "(?:00)?" : String(mm).padStart(2, "0");
  return new RegExp(`(?<![\\d:])0?${hh}\\s?(?:h|:|gio)\\s?${minutes}(?!\\d)`, "u").test(folded);
}

const DEADLINE_WORDS = /\bhan cuoi\b|\bnop bai\b|\bdeadline\b/u;
const TOMORROW_WORDS = /\bmai\b|\btomorrow\b/u;
const SOON_WORDS = /\b1 tieng\b|\bmot tieng\b|\bhours?\b/u;

/**
 * A staff member of the class already did the reminder in its main group: the bot then skips its own, records who and when, and no
 * lapse is counted. Text may be in any Unicode form or without diacritics.
 * - From 12:00 on the class's deadline day (Saturday), a text with "hạn cuối", "nộp bài" or "deadline" is the deadline reminder.
 * - From 12:00 the day before a lesson, a text with the lesson's time and "mai" / "tomorrow" is the day-before reminder; with the time
 *   and "1 tiếng" / "hour", the one-hour reminder.
 */
export function onGroupText(ctx: Ctx, e: IncomingEvent): void {
  if (modeOf(ctx) === "off") return;
  const cls = staffClassOf(ctx, e);
  if (!cls || e.kind !== "message" || !e.text) return;
  const folded = foldVi(e.text);
  const set = ctx.settings.get<RemindersSettings>(cls.id);
  const day = vnDay(e.at);

  if (vnParts(e.at).weekday === set.deadlineAt.weekday && e.at.getTime() >= atTime(day, "12:00").getTime() && DEADLINE_WORDS.test(folded)) {
    markByPerson(ctx, deadlineKey(cls.id, isoWeekVn(e.at)), e.senderId, e.at);
  }

  const wantsTomorrow = TOMORROW_WORDS.test(folded);
  const wantsSoon = SOON_WORDS.test(folded);
  if (!wantsTomorrow && !wantsSoon) return;
  for (const s of ctx.pack.calendar.list(cls.id, e.at, new Date(e.at.getTime() + 49 * 3_600_000), { status: ["planned"] })) {
    if (!isNewFor(cls, set, s.date)) continue;
    if (e.at.getTime() < atTime(addDays(s.date, -1), "12:00").getTime()) continue;
    const p = vnParts(s.startAt);
    if (!mentionsTime(folded, p.hh, p.mm)) continue;
    if (wantsTomorrow && s.date === addDays(day, 1)) markByPerson(ctx, tomorrowKey(s.id), e.senderId, e.at);
    if (wantsSoon && s.date === day) markByPerson(ctx, soonKey(s.id), e.senderId, e.at);
  }
}

/** A reminder still queued after its window closed is cancelled before it is sent, and its step recorded as skipped. */
export function onSendLate(ctx: Ctx, e: { outboxId: string }): void {
  const row = ctx.db.prepare("SELECT feature, idempotency_key AS key, state FROM outbox WHERE id = ?").get(e.outboxId) as { feature: string; key: string; state: string } | undefined;
  const prefix = `${FEATURE_ID}:`;
  if (row?.feature !== FEATURE_ID || row.state !== "queued" || !row.key.startsWith(prefix)) return;
  if (!ctx.pack.cancelQueued(e.outboxId, FEATURE_ID, "past its window: not posted")) return;
  ledgerOf(ctx).markSkipped(row.key.slice(prefix.length).replace(/#\d+$/u, ""), "still queued when its window closed: not posted");
}

export const remindersObservers: Observer[] = [
  {
    id: "reminder-late",
    on: "send.late",
    handle(c, e: { outboxId: string }) {
      onSendLate(c as Ctx, e);
      return Promise.resolve();
    },
  },
  {
    id: "done-by-person",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "group" && typeof e.text === "string",
    handle(c, e: IncomingEvent) {
      onGroupText(c as Ctx, e);
      return Promise.resolve();
    },
  },
];
