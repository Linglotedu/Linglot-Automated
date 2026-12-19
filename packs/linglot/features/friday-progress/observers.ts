import { foldVi, isoWeekVn, type IncomingEvent, type Observer } from "@linglot/core";
import type { ClassRecord } from "../../src/domain/classes.js";
import { atTime, FEATURE_ID, ledgerOf, markByPerson, modeOf, tableDay, tableKey, tableWindow, type Ctx } from "./engine.js";
import type { FridayProgressSettings } from "./settings.js";

/** The active class whose main group (its 1-1 group for a 1-1 class) this text was posted in by a staff member of the class. */
function staffClassOf(ctx: Ctx, e: IncomingEvent): ClassRecord | undefined {
  if (e.kind !== "message" || e.threadKind !== "group" || e.fromSelf === true || !e.text) return undefined;
  const g = ctx.directory.group(e.threadId);
  if (!g?.active || g.classId === undefined) return undefined;
  const cls = ctx.pack.classes.get(g.classId);
  if (!cls || cls.status !== "active" || g.kind !== (cls.kind === "one_to_one" ? "one_to_one" : "main")) return undefined;
  return ctx.pack.people.isStaffOf(e.senderId, cls.id) ? cls : undefined;
}

const MARKS = /[✅✔✓☑❌✗✘✖❎]/gu;
const TABLE_WORDS = /\btien do\b|\bthong ke tam thoi\b|\bprogress\b/u;

/** A progress table: three check or cross marks or more, or the words "tiến độ", "thống kê tạm thời" or "progress". */
export function looksLikeTable(text: string): boolean {
  return (text.match(MARKS)?.length ?? 0) >= 3 || TABLE_WORDS.test(foldVi(text));
}

/**
 * A staff member of the class (a human TA, the GV, the management) posted the week's table in its main group, from
 * `byPersonFrom` (12:00) on the table's day until its window closes: the bot then skips its own, records who and when, and
 * no lapse is counted. Text may be in any Unicode form or without diacritics.
 */
export function onGroupText(ctx: Ctx, e: IncomingEvent): void {
  if (modeOf(ctx) === "off") return;
  const cls = staffClassOf(ctx, e);
  if (!cls || e.kind !== "message" || !e.text) return;
  const set = ctx.settings.get<FridayProgressSettings>(cls.id);
  const week = isoWeekVn(e.at);
  const from = atTime(tableDay(set, week), set.byPersonFrom);
  const { until } = tableWindow(set, week);
  if (e.at.getTime() < from.getTime() || e.at.getTime() >= until.getTime()) return;
  if (!looksLikeTable(e.text)) return;
  markByPerson(ctx, tableKey(cls.id, week), e.senderId, e.at);
}

/** A table still queued after its window closed is cancelled before it is sent, and its step recorded as skipped. */
export function onSendLate(ctx: Ctx, e: { outboxId: string }): void {
  const row = ctx.db.prepare("SELECT feature, idempotency_key AS key, state FROM outbox WHERE id = ?").get(e.outboxId) as { feature: string; key: string; state: string } | undefined;
  const prefix = `${FEATURE_ID}:`;
  if (row?.feature !== FEATURE_ID || row.state !== "queued" || !row.key.startsWith(prefix)) return;
  if (!ctx.pack.cancelQueued(e.outboxId, FEATURE_ID, "past its window: not posted")) return;
  ledgerOf(ctx).markSkipped(row.key.slice(prefix.length).replace(/#\d+$/u, ""), "still queued when its window closed: not posted");
}

export const fridayProgressObservers: Observer[] = [
  {
    id: "table-late",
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
