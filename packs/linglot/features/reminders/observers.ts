import type { Observer } from "@linglot/core";
import { FEATURE_ID, ledgerOf, type Ctx } from "./engine.js";

/** A reminder still queued when its lesson starts is cancelled before it is sent, and its step recorded as skipped. */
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
];
