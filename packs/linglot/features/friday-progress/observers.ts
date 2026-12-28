import { foldVi, isoWeekVn, UNSEEN, type IncomingEvent, type Observer } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { saysStats, showsResults, staffPostOf } from "../../src/stats.js";
import { atTime, FEATURE_ID, ledgerOf, markByPerson, modeOf, tableDay, tableDone, tableKey, tableWindow, type Ctx } from "./engine.js";
import type { FridayProgressSettings } from "./settings.js";

const MARKS = /[✅✔✓☑❌✗✘✖❎]/gu;
const TABLE_WORDS = /\btien do\b|\bthong ke tam thoi\b|\bprogress\b/u;

/** A progress table: three check or cross marks or more, or the words "tiến độ", "thống kê tạm thời" or "progress". */
export function looksLikeTable(text: string): boolean {
  return (text.match(MARKS)?.length ?? 0) >= 3 || TABLE_WORDS.test(foldVi(text));
}

/**
 * A staff member of the class posted the week's table in its main group, from `byPersonFrom` (12:00) on the table's day until
 * its window closes: Vinh then posts none. A table as text is recognised by its words; a picture is looked at.
 */
export async function onGroupPost(ctx: Ctx, e: IncomingEvent): Promise<void> {
  if (modeOf(ctx) === "off") return;
  const cls = staffPostOf(ctx, e);
  if (!cls || e.kind !== "message") return;
  const set = ctx.settings.get<FridayProgressSettings>(cls.id);
  const week = isoWeekVn(e.at);
  const { dueAt, until } = tableWindow(set, week);
  if (e.at.getTime() < atTime(tableDay(set, week), set.byPersonFrom).getTime() || e.at.getTime() >= until.getTime()) return;
  const text = e.text ?? "";
  const photos = e.attachments.filter((a) => a.kind === "photo");
  const seen = looksLikeTable(text) || (photos.length > 0 && ((await showsResults(ctx, cls.id, photos)) ?? saysStats(text)));
  if (!seen) return;
  markByPerson(ctx, tableKey(cls.id, week), e.senderId, e.at);
  // A table posted in the afternoon does not bring the children's lists forward: those keep their evening time.
  if (e.at.getTime() >= dueAt.getTime()) tableDone(ctx, cls.id, week);
}

const PREFIX = `${FEATURE_ID}:`;
/** The ledger key of an outbox row of this feature's table; undefined for any other message. */
function tableOfSend(ctx: Ctx, outboxId: string): { key: string; state: string } | undefined {
  const row = ctx.db.prepare("SELECT feature, idempotency_key AS key, state FROM outbox WHERE id = ?").get(outboxId) as { feature: string; key: string; state: string } | undefined;
  return row?.feature === FEATURE_ID && row.key.startsWith(`${PREFIX}friday-table:`) ? { key: row.key.slice(PREFIX.length).replace(/#\d+$/u, ""), state: row.state } : undefined;
}

/** A table still queued after its window closed is cancelled before it is sent, and its step recorded as skipped. */
export function onSendLate(ctx: Ctx, e: { outboxId: string }): void {
  const t = tableOfSend(ctx, e.outboxId);
  if (t?.state !== "queued" || !ctx.pack.cancelQueued(e.outboxId, FEATURE_ID, "past its window: not posted")) return;
  ledgerOf(ctx).markSkipped(t.key, "still queued when its window closed: not posted");
}

export const fridayProgressObservers: Observer[] = [
  {
    // The table reached the main group: each child's list of missing work follows it.
    id: "table-sent",
    on: "send.done",
    handle(c, e: { outboxId: string }) {
      const t = tableOfSend(c as Ctx, e.outboxId);
      const [, classId, week] = t?.key.split(":") ?? [];
      if (classId !== undefined && week !== undefined) tableDone(c as Ctx, classId, week);
      return Promise.resolve();
    },
  },
  {
    // Zalo showed the table to nobody: the children's own lists do not wait for it.
    id: "table-unseen",
    on: "send.skipped",
    handle(c, e: { outboxId: string; reason: string }) {
      const [, classId, week] = (e.reason === UNSEEN ? tableOfSend(c as Ctx, e.outboxId)?.key.split(":") : undefined) ?? [];
      if (classId !== undefined && week !== undefined) tableDone(c as Ctx, classId, week);
      return Promise.resolve();
    },
  },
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
    filter: (e: IncomingEvent) => e.kind === "message" && e.threadKind === "group",
    handle(c, e: IncomingEvent) {
      // Not waited for: looking at a picture takes longer than a message may hold up the others.
      void onGroupPost(c as Ctx, e).catch((err: unknown) => (c as Ctx).log.warn({ err: msgOf(err) }, "a post in the main group could not be checked for a table"));
      return Promise.resolve();
    },
  },
];
