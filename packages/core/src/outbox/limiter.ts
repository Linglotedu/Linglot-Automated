import type { Db } from "../db/database.js";
import type { SettingsRegistry } from "../settings/settings.js";
import { inQuietHours, vnDate, vnParts } from "../time/vn-time.js";
import type { OutboxPurpose } from "./outbox.js";
import { REPLY_GAP_MS, type OutboxSettings } from "./settings.js";

export type Audience = "family" | "staff" | "control";
export type LimitVerdict = { ok: true } | { ok: false; retryAt: Date; reason: string };

const MINUTE_MS = 60_000;
const KEEP_DAYS = 3;

/** A reply (priority 0 or 1) in a staff, control or test thread: the per-thread limits do not hold it. */
export const isConversation = (audience: Audience, purpose: OutboxPurpose, priority: number): boolean => audience !== "family" && purpose === "message" && priority <= 1;

/** First instant after `from` at which Vietnam reads `hm` (HH:mm). */
function nextVnClock(from: Date, hm: string): Date {
  const [hh, mm] = hm.split(":").map(Number) as [number, number];
  const p = vnParts(from);
  const today = vnDate(p.y, p.m, p.d, hh, mm);
  return today.getTime() > from.getTime() ? today : vnDate(p.y, p.m, p.d + 1, hh, mm);
}

/**
 * Every attempt, a failed one too, is recorded by the dispatcher with recordSend, so retries count against the limits.
 * Decides whether a send is allowed now, from the log of earlier sends. Messages and returns share the message
 * budgets (returns also have their own daily budget); reactions have their own budgets and ignore thread spacing.
 */
export class Limiter {
  constructor(
    private readonly db: Db,
    private readonly deps: { settings: SettingsRegistry; lastIncomingAt: (threadId: string) => Date | undefined },
  ) {}

  canSend(threadId: string, audience: Audience, now: Date, purpose: OutboxPurpose = "message", priority = 3): LimitVerdict {
    const s = this.deps.settings.effective<OutboxSettings>("outbox");
    const blocks: { at: Date; reason: string }[] = [];
    const block = (at: Date, reason: string): void => void blocks.push({ at, reason });
    const t = now.getTime();

    if (audience === "family" && inQuietHours(now, s.quietStart, s.quietEnd)) {
      const last = this.deps.lastIncomingAt(threadId);
      // Only replies (priority 0 and 1) may answer someone who just wrote; nudges and broadcasts still wait.
      const exempt = priority <= 1 && last !== undefined && t - last.getTime() <= s.quietExemptMinutes * MINUTE_MS;
      if (!exempt) block(nextVnClock(now, s.quietEnd), "quiet hours");
    }

    const p = vnParts(now);
    const dayStart = vnDate(p.y, p.m, p.d).toISOString();
    const nextMidnight = vnDate(p.y, p.m, p.d + 1);

    if (purpose === "reaction") {
      this.windowBlock(["reaction"], undefined, t - MINUTE_MS, s.reactionsPerMinute, MINUTE_MS, "reaction per-minute limit", block);
      if (this.count(["reaction"], undefined, dayStart) >= s.reactionsPerDay) block(nextMidnight, "reaction daily limit");
    } else {
      const shared: OutboxPurpose[] = ["message", "return"];
      this.windowBlock(shared, undefined, t - MINUTE_MS, s.globalPerMinute, MINUTE_MS, "global per-minute limit", block);
      if (this.count(shared, undefined, dayStart) >= s.globalPerDay) block(nextMidnight, "global daily limit");
      if (purpose === "return" && this.count(["return"], undefined, dayStart) >= s.returnsPerDay) block(nextMidnight, "return daily limit");
      // A reply to a person who is talking to the account in an internal thread only waits for the one before it.
      const conversing = isConversation(audience, purpose, priority);
      const spacing = conversing ? Math.min(REPLY_GAP_MS, s.threadSpacingSeconds * 1000) : s.threadSpacingSeconds * 1000;
      const recent = this.sendTimes(shared, threadId, t - spacing);
      if (recent.length > 0) block(new Date(recent[recent.length - 1]! + spacing), "thread spacing");
      if (!conversing) this.windowBlock(shared, threadId, t - 10 * MINUTE_MS, s.threadPer10Minutes, 10 * MINUTE_MS, "thread 10-minute limit", block);
    }

    if (blocks.length === 0) return { ok: true };
    const latest = blocks.reduce((a, b) => (b.at.getTime() > a.at.getTime() ? b : a));
    return { ok: false, retryAt: latest.at, reason: latest.reason };
  }

  recordSend(threadId: string, now: Date, purpose: OutboxPurpose = "message"): void {
    this.db.prepare("INSERT INTO outbox_sends (thread_id, purpose, at) VALUES (?, ?, ?)").run(threadId, purpose, now.toISOString());
    this.db.prepare("DELETE FROM outbox_sends WHERE at < ?").run(new Date(now.getTime() - KEEP_DAYS * 86_400_000).toISOString());
  }

  /** Sends after `sinceMs` (exclusive), oldest first, as epoch milliseconds. */
  private sendTimes(purposes: OutboxPurpose[], threadId: string | undefined, sinceMs: number): number[] {
    const marks = purposes.map(() => "?").join(", ");
    const rows = this.db
      .prepare(`SELECT at FROM outbox_sends WHERE purpose IN (${marks}) AND at > ? ${threadId === undefined ? "" : "AND thread_id = ?"} ORDER BY at`)
      .all(...purposes, new Date(sinceMs).toISOString(), ...(threadId === undefined ? [] : [threadId])) as { at: string }[];
    return rows.map((r) => new Date(r.at).getTime());
  }

  private count(purposes: OutboxPurpose[], threadId: string | undefined, sinceIso: string): number {
    const marks = purposes.map(() => "?").join(", ");
    const row = this.db
      .prepare(`SELECT COUNT(*) AS n FROM outbox_sends WHERE purpose IN (${marks}) AND at >= ? ${threadId === undefined ? "" : "AND thread_id = ?"}`)
      .get(...purposes, sinceIso, ...(threadId === undefined ? [] : [threadId])) as { n: number };
    return row.n;
  }

  /** At most `max` sends inside a sliding window; when full, the window clears when enough old sends roll off. */
  private windowBlock(
    purposes: OutboxPurpose[],
    threadId: string | undefined,
    sinceMs: number,
    max: number,
    windowMs: number,
    reason: string,
    block: (at: Date, reason: string) => void,
  ): void {
    const times = this.sendTimes(purposes, threadId, sinceMs);
    if (times.length >= max) block(new Date(times[times.length - max]! + windowMs), reason);
  }
}
