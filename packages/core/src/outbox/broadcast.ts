import { randomUUID } from "node:crypto";
import type { Db } from "../db/database.js";
import type { OutgoingMessage } from "../channel/channel.js";
import type { Clock } from "../time/clock.js";
import type { SettingsRegistry } from "../settings/settings.js";
import { vnDate, vnParts } from "../time/vn-time.js";
import type { Outbox } from "./outbox.js";
import type { OutboxSettings } from "./settings.js";

export type BroadcastMessage = Omit<OutgoingMessage, "threadId" | "threadKind">;
type BroadcastCreate = { threadIds: string[]; message: BroadcastMessage; requestedBy: string; feature: string };
type BroadcastProgress = { total: number; sent: number; skipped: number; failed: number; cancelled: number; nextAt?: Date };
type BroadcastState = "pending_confirmation" | "running" | "done" | "cancelled";

type BroadcastRow = {
  id: string; feature: string; requested_by: string; message_json: string; state: string; retry_scheduled: number;
  created_at: string; confirmed_at: string | null;
};
type ItemRow = {
  id: number; position: number; thread_id: string; attempt: number; outbox_id: string | null; dropped_at: string | null;
  o_state: string | null; o_reason: string | null; o_updated: string | null; o_not_before: string | null;
};
type RawItemRow = ItemRow & { parts: number; parts_sent: number; parts_open: number };

/**
 * One row per item. A long message is several outbox parts (one part group); `outbox_id` is the first. The item takes the
 * state of the whole group: open while any part waits, sent only when every part went out, and "partial" when some
 * parts went out and the rest never will (counted as not sent, and never sent again: that would repeat the first part).
 */
const ITEMS_SQL = `
  SELECT i.id, i.position, i.thread_id, i.attempt, i.outbox_id, i.dropped_at,
         o.state AS o_state, o.reason AS o_reason, o.not_before AS o_not_before,
         (SELECT MAX(p.updated_at) FROM outbox p WHERE p.part_group = o.part_group) AS o_updated,
         (SELECT COUNT(*) FROM outbox p WHERE p.part_group = o.part_group) AS parts,
         (SELECT COUNT(*) FROM outbox p WHERE p.part_group = o.part_group AND p.state IN ('sent', 'sent_unrecorded')) AS parts_sent,
         (SELECT COUNT(*) FROM outbox p WHERE p.part_group = o.part_group AND p.state IN ('queued', 'sending')) AS parts_open
  FROM broadcast_items i LEFT JOIN outbox o ON o.id = i.outbox_id
  WHERE i.broadcast_id = ? ORDER BY i.id`;

const PARTIAL = "partial";

function itemOf(r: RawItemRow): ItemRow {
  const { parts, parts_sent: sent, parts_open: open, ...item } = r;
  if (item.o_state === null || parts <= 1) return item;
  if (open > 0) return { ...item, o_state: OPEN_STATES.has(item.o_state) ? item.o_state : "queued" };
  if (sent === parts) return { ...item, o_state: "sent" };
  if (sent > 0) return { ...item, o_state: PARTIAL };
  return item;
}

/** A released item is finished once it can no longer change: sent, failed, skipped, cancelled, or only a draft. */
const POLL_MS = 60_000;
const OPEN_STATES = new Set(["queued", "sending"]);
const SENT_STATES = new Set(["sent", "sent_unrecorded"]);

/**
 * One message to many threads, sent one at a time. The next thread is released when the previous item reaches
 * any final state, after a random gap. Threads that failed are tried once more after all the others.
 * Everything is stored, so a restart picks up where it stopped and never sends a thread twice.
 * Call `start()` once so finished sends move the chain along (and to resume after a restart).
 */
export class Broadcasts {
  private unsubscribe: (() => void) | undefined;
  private cancelPoll: (() => void) | undefined;
  private advancing = false;
  private again = false;

  constructor(
    private readonly db: Db,
    private readonly deps: {
      outbox: Outbox;
      clock: Pick<Clock, "now" | "setTimer">;
      settings: SettingsRegistry;
      /** Returns a number in [0, 1). Injected so tests are deterministic. */
      random: () => number;
      logger?: { warn(obj: Record<string, unknown>, msg?: string): void };
    },
  ) {}

  /** Starts following the outbox and continues any broadcast left running. Call after the dispatcher's own start. */
  start(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = this.deps.outbox.onFinished(() => this.advance());
    this.advance();
    this.armPoll();
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.cancelPoll?.();
    this.cancelPoll = undefined;
  }

  /** Safety net: a missed notification can delay a chain by at most one poll. */
  private armPoll(): void {
    this.cancelPoll = this.deps.clock.setTimer(new Date(this.deps.clock.now().getTime() + POLL_MS), () => {
      if (!this.unsubscribe) return;
      this.advance();
      this.armPoll();
    });
  }

  create(b: BroadcastCreate): { id: string; needsConfirmation: boolean; finishesBefore2130: boolean } {
    const threadIds = [...new Set(b.threadIds)];
    if (threadIds.length === 0) throw new Error("A broadcast needs at least one thread");
    const s = this.settings();
    const needsConfirmation = threadIds.length > s.broadcastConfirmAboveGroups;
    const now = this.deps.clock.now();
    const id = randomUUID();
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO broadcasts (id, feature, requested_by, message_json, state, created_at, confirmed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, b.feature, b.requestedBy, JSON.stringify(b.message), needsConfirmation ? "pending_confirmation" : "running", now.toISOString(), needsConfirmation ? null : now.toISOString());
      const insert = this.db.prepare("INSERT INTO broadcast_items (broadcast_id, position, thread_id) VALUES (?, ?, ?)");
      threadIds.forEach((t, i) => insert.run(id, i, t));
    })();
    const finishesBefore2130 = canFinishBeforeQuiet(threadIds.length, now, s);
    if (!needsConfirmation) this.advance();
    return { id, needsConfirmation, finishesBefore2130 };
  }

  /** Whether `count` threads could all be sent before quiet hours start today, judged now with the longest gap (for a preview). */
  canFinishBeforeQuiet(count: number): boolean {
    return canFinishBeforeQuiet(count, this.deps.clock.now(), this.settings());
  }

  /** Releases a broadcast that waited for approval. Confirming twice does nothing; a cancelled one cannot be confirmed. */
  confirm(id: string, by: string): void {
    const b = this.row(id);
    if (b.state === "running" || b.state === "done") return;
    if (b.state !== "pending_confirmation") throw new Error(`Broadcast ${id} is ${b.state} and cannot be confirmed`);
    const now = this.deps.clock.now().toISOString();
    this.db.prepare("UPDATE broadcasts SET state = 'running', confirmed_by = ?, confirmed_at = ? WHERE id = ?").run(by, now, id);
    this.advance();
  }

  /** Stops the broadcast. Items still waiting in the outbox are cancelled; one already being sent finishes. */
  cancel(id: string, by: string): void {
    const b = this.row(id);
    if (b.state === "cancelled" || b.state === "done") return;
    this.db.prepare("UPDATE broadcasts SET state = 'cancelled', cancelled_by = ?, cancelled_at = ? WHERE id = ?").run(by, this.deps.clock.now().toISOString(), id);
    // Every part still waiting is cancelled, not only the first: a stop stops the whole message.
    const waiting = this.db
      .prepare(
        `SELECT p.id FROM broadcast_items i JOIN outbox o ON o.id = i.outbox_id JOIN outbox p ON p.part_group = o.part_group
         WHERE i.broadcast_id = ? AND p.state = 'queued' ORDER BY p.seq`,
      )
      .all(id) as { id: string }[];
    for (const w of waiting) this.deps.outbox.cancel(w.id, `broadcast cancelled by ${by}`);
  }

  state(id: string): BroadcastState {
    return this.row(id).state as BroadcastState;
  }

  progress(id: string): BroadcastProgress {
    const b = this.row(id);
    const items = this.items(id);
    const p: BroadcastProgress = { total: 0, sent: 0, skipped: 0, failed: 0, cancelled: 0 };
    const byPosition = new Map<number, ItemRow>();
    for (const item of items) {
      if (item.attempt === 1) p.total++;
      // A retry that has not been released yet does not hide the first attempt's result.
      if (item.attempt === 1 || item.outbox_id || item.dropped_at) byPosition.set(item.position, item);
    }
    let nextAt: Date | undefined;
    for (const item of byPosition.values()) {
      if (item.dropped_at) p.skipped++;
      else if (!item.outbox_id) { if (b.state === "cancelled") p.cancelled++; }
      else if (SENT_STATES.has(item.o_state ?? "")) p.sent++;
      else if (item.o_state === "failed" || item.o_state === PARTIAL) p.failed++;
      else if (item.o_state === "skipped" || item.o_state === "draft") p.skipped++;
      else if (item.o_state === "cancelled") p.cancelled++;
      else if (item.o_state === "queued" && item.o_not_before) {
        const at = new Date(item.o_not_before);
        if (at.getTime() > this.deps.clock.now().getTime()) nextAt = at;
      }
    }
    return nextAt ? { ...p, nextAt } : p;
  }

  /** Moves every running broadcast forward as far as it can go now. Safe to call at any time. */
  advance(): void {
    if (this.advancing) {
      this.again = true;
      return;
    }
    this.advancing = true;
    try {
      do {
        this.again = false;
        const ids = this.db.prepare("SELECT id FROM broadcasts WHERE state = 'running' ORDER BY created_at, id").all() as { id: string }[];
        for (const { id } of ids) {
          try {
            this.step(id);
          } catch (err) {
            this.deps.logger?.warn({ broadcastId: id, err: err instanceof Error ? err.message : String(err) }, "broadcast step failed");
          }
        }
      } while (this.again);
    } finally {
      this.advancing = false;
    }
  }

  private step(id: string): void {
    const b = this.row(id);
    for (;;) {
      const items = this.items(id);
      const open = items.some((i) => i.outbox_id && OPEN_STATES.has(i.o_state ?? ""));
      if (open) return;

      const next = items.find((i) => !i.outbox_id && !i.dropped_at);
      if (next) {
        this.release(b, next, this.lastFinishedAt(items));
        continue;
      }
      if (!b.retry_scheduled) {
        // An "uncertain delivery" may have gone out, so it is never sent again.
        const retry = items.filter((i) => i.attempt === 1 && i.o_state === "failed" && i.o_reason !== "uncertain delivery");
        const insert = this.db.prepare("INSERT INTO broadcast_items (broadcast_id, position, thread_id, attempt) VALUES (?, ?, ?, 2)");
        this.db.transaction(() => {
          this.db.prepare("UPDATE broadcasts SET retry_scheduled = 1 WHERE id = ?").run(id);
          for (const i of retry) insert.run(id, i.position, i.thread_id);
        })();
        b.retry_scheduled = 1;
        if (retry.length > 0) continue;
      }
      this.db.prepare("UPDATE broadcasts SET state = 'done' WHERE id = ?").run(id);
      return;
    }
  }

  private release(b: BroadcastRow, item: ItemRow, previousEnd: Date | undefined): void {
    const s = this.settings();
    const gapSeconds = s.broadcastGapMinSeconds + this.deps.random() * Math.max(0, s.broadcastGapMaxSeconds - s.broadcastGapMinSeconds);
    const notBefore = previousEnd ? new Date(previousEnd.getTime() + gapSeconds * 1000) : undefined;
    const message = { ...(JSON.parse(b.message_json) as BroadcastMessage), threadId: item.thread_id, threadKind: "group" as const };
    // A crash between the enqueue and the link is safe: the key is fixed, so the next try finds the same row.
    this.db.transaction(() => {
    const result = this.deps.outbox.enqueue(message, {
      priority: 3,
      idempotencyKey: `broadcast:${b.id}:${item.position}:${item.attempt}`,
      feature: b.feature,
      correlationId: `broadcast:${b.id}`,
      cleared: `broadcast:${b.id}`,
      ...(notBefore ? { notBefore } : {}),
    });
    if (result.dropped) {
      this.db.prepare("UPDATE broadcast_items SET dropped_at = ? WHERE id = ?").run(this.deps.clock.now().toISOString(), item.id);
    } else {
      this.db.prepare("UPDATE broadcast_items SET outbox_id = ? WHERE id = ?").run(result.id, item.id);
    }
    })();
  }

  /** When the most recent released item reached its final state. */
  private lastFinishedAt(items: ItemRow[]): Date | undefined {
    let last: Date | undefined;
    for (const i of items) {
      const stamp = i.dropped_at ?? (i.outbox_id ? i.o_updated : null);
      if (!stamp) continue;
      const at = new Date(stamp);
      if (!last || at.getTime() > last.getTime()) last = at;
    }
    return last;
  }

  private settings(): OutboxSettings {
    return this.deps.settings.effective<OutboxSettings>("outbox");
  }

  private row(id: string): BroadcastRow {
    const r = this.db.prepare("SELECT * FROM broadcasts WHERE id = ?").get(id) as BroadcastRow | undefined;
    if (!r) throw new Error(`Unknown broadcast ${id}`);
    return r;
  }

  private items(id: string): ItemRow[] {
    return (this.db.prepare(ITEMS_SQL).all(id) as RawItemRow[]).map(itemOf);
  }
}

/** Estimates with the longest gap and jitter: the first item goes out at once, the others follow one gap apart. */
export function canFinishBeforeQuiet(count: number, now: Date, s: Pick<OutboxSettings, "quietStart" | "quietEnd" | "broadcastGapMaxSeconds" | "jitterMaxSeconds">): boolean {
  if (s.quietStart === s.quietEnd) return true;
  const [qh, qm] = s.quietStart.split(":").map(Number) as [number, number];
  const [eh, em] = s.quietEnd.split(":").map(Number) as [number, number];
  const p = vnParts(now);
  const dayStart = vnDate(p.y, p.m, p.d, eh, em);
  const cutoff = vnDate(p.y, p.m, p.d, qh, qm);
  const start = now.getTime() < dayStart.getTime() ? dayStart : now;
  const finish = start.getTime() + ((count - 1) * s.broadcastGapMaxSeconds + count * s.jitterMaxSeconds) * 1000;
  return start.getTime() < cutoff.getTime() && finish < cutoff.getTime();
}
