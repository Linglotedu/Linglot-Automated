import { foldVi, type IncomingEvent, type Observer } from "@linglot/core";
import { biText } from "@linglot/core";
import { vnDay } from "../../src/domain/calendar.js";
import { ddmmOfDate, FEATURE_ID, isLive, ledgerOf, stepKey, meetingOf, modeOf, settingsOf, staffGroup, staffNames, startOf, type Ctx } from "./engine.js";

const ABSENT_WORD = /\b(?:vang|nghi|absent)\b/u;
const LATE_WORD = /\b(?:muon|late)\b/u;

/**
 * An excuse: "xin phép" with "vắng", "muộn" or "nghỉ", or the English words "excuse(d)", "late" or "absent" (folded text, so any Unicode
 * form and no diacritics also read). `kind` is "late" when only lateness is named; unclear words count as an absence.
 */
export function readExcuse(text: string): { kind: "absent" | "late" } | undefined {
  const f = foldVi(text);
  const vi = /\bxin phep\b/u.test(f) && (ABSENT_WORD.test(f) || LATE_WORD.test(f));
  const en = /\b(?:excuse|excused|late|absent)\b/u.test(f);
  if (!vi && !en) return undefined;
  return { kind: ABSENT_WORD.test(f) || !LATE_WORD.test(f) ? "absent" : "late" };
}

/** A member of the staff group, or of the staff of any active class. */
async function staffName(ctx: Ctx, senderId: string, fallback: string): Promise<string | undefined> {
  const group = staffGroup(ctx);
  if (group.ok) {
    const name = (await staffNames(ctx, group.groupId)).get(senderId);
    if (name !== undefined) return name;
  }
  return ctx.pack.classes.list({ status: "active" }).some((c) => ctx.pack.people.isStaffOf(senderId, c.id)) ? fallback.trim() || senderId : undefined;
}

/**
 * A direct message from staff on the meeting day, before the meeting starts, asking for permission to miss it or to be late: it is
 * stored (the first one of each person stands) and acknowledged once; the 21:25 list names it. Anything else is not an excuse.
 */
export async function onDirectMessage(ctx: Ctx, e: IncomingEvent): Promise<void> {
  const mode = modeOf(ctx);
  if (mode === "off" || e.kind !== "message" || e.fromSelf === true || !e.text) return;
  const date = vnDay(e.at);
  const m = meetingOf(ctx, date);
  if (!isLive(m, mode)) return;
  const set = settingsOf(ctx);
  if (e.at.getTime() >= startOf(set, date).getTime()) return;
  const excuse = readExcuse(e.text);
  if (!excuse) return;
  const name = await staffName(ctx, e.senderId, e.senderName);
  if (name === undefined) return;
  const added = ctx.db
    .prepare("INSERT INTO f_meetings_excuses (meeting_id, person_id, kind, text, at, name) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .run(date, e.senderId, excuse.kind, e.text.trim().slice(0, 300), e.at.toISOString(), name).changes;
  if (added === 0) return;
  const b = ctx.templates.both("meeting-excuse-ack", { date: ddmmOfDate(date), time: set.at, kind: excuse.kind === "late" ? { vi: "đến muộn", en: "late" } : { vi: "vắng", en: "absent" } });
  ctx.send({ threadId: e.senderId, threadKind: "user", ...biText(b) }, { priority: 1, idempotencyKey: `${FEATURE_ID}:ack:${date}:${e.senderId}` });
}

/** A meeting reminder still queued when the meeting starts is cancelled before it is sent, and its step recorded as skipped. */
export function onSendLate(ctx: Ctx, e: { outboxId: string }): void {
  const row = ctx.db.prepare("SELECT feature, idempotency_key AS key, state FROM outbox WHERE id = ?").get(e.outboxId) as { feature: string; key: string; state: string } | undefined;
  const m = row?.feature === FEATURE_ID && row.state === "queued" ? /^meetings:remind-([12]):(\d{4}-\d{2}-\d{2})/u.exec(row.key) : null;
  if (!m) return;
  if (!ctx.pack.cancelQueued(e.outboxId, FEATURE_ID, "the meeting had started: not posted")) return;
  ledgerOf(ctx).markSkipped(stepKey(m[1] === "1" ? "reminder-1" : "reminder-2", m[2] as string), "still queued when the meeting started: not posted");
}

export const meetingsObservers: Observer[] = [
  {
    id: "reminder-late",
    on: "send.late",
    handle(c, e: { outboxId: string }) {
      onSendLate(c as Ctx, e);
      return Promise.resolve();
    },
  },
  {
    id: "excuse",
    on: "message.received",
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "user" && typeof e.text === "string",
    handle(c, e: IncomingEvent) {
      return onDirectMessage(c as Ctx, e);
    },
  },
];
