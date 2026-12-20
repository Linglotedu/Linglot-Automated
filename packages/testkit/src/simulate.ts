import { inQuietHours, REPLY_GAP_MS, vnDate, vnParts, type OutgoingMessage } from "@linglot/core";
import type { TestBot } from "./test-bot.js";

/** One scripted moment of a simulated week: `at` is a Vietnam weekday and time ("Mon 08:00", "Tue 10:00"). */
export type SimStep = { at: string; do: (tb: TestBot) => Promise<void> };

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAY_MS = 86_400_000;

/**
 * The instant of "Mon 08:00" in the seven days that start at the Vietnam midnight of `from` (the first such weekday
 * on or after that day).
 */
export function stepTime(from: Date, at: string): Date {
  const m = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (\d{1,2}):(\d{2})$/.exec(at);
  if (!m) throw new Error(`Step time "${at}" must look like "Mon 08:00"`);
  const hh = Number(m[2]);
  const mm = Number(m[3]);
  if (hh > 23 || mm > 59) throw new Error(`Step time "${at}" is not a time of day`);
  const p = vnParts(from);
  const ahead = (WEEKDAYS.indexOf(m[1] as string) + 1 - p.weekday + 7) % 7;
  return vnDate(p.y, p.m, p.d + ahead, hh, mm);
}

const MINUTE_MS = 60_000;

/**
 * Brings the bot to `target`, passing time in steps of `stepMinutes` (default 5) instead of minute by minute: the minute jobs
 * run once per step, and whatever they queued is sent before the next. Every clock time the centre uses is a multiple of
 * five minutes, so nothing is skipped; nights (23:30 to 05:00) go by in one step.
 */
export async function passTo(tb: TestBot, target: Date, stepMinutes = 5): Promise<void> {
  const step = stepMinutes * MINUTE_MS;
  const waiting = (): boolean =>
    tb.bot.services.db.prepare("SELECT 1 FROM outbox WHERE state = 'queued' AND (not_before IS NULL OR not_before <= ?) LIMIT 1").get(tb.clock.now().toISOString()) !== undefined;
  await tb.run(0);
  while (tb.clock.now().getTime() < target.getTime()) {
    const now = tb.clock.now().getTime();
    const p = vnParts(tb.clock.now());
    const asleep = p.hh * 60 + p.mm >= 23 * 60 + 30 || p.hh < 5;
    const morning = vnDate(p.y, p.m, p.hh < 5 ? p.d : p.d + 1, 5).getTime();
    const next = Math.min(target.getTime(), asleep ? morning : (Math.floor(now / step) + 1) * step);
    await tb.clock.leap(next - now);
    if (waiting()) await tb.flush();
  }
}

/**
 * Runs the bot for `days` days from the Vietnam midnight of its clock, doing each step at its time on the fake clock
 * (steps at the same time keep their order). A step may itself move the clock; the next step must still be ahead.
 * Steps that fall after the last day are left out, so a shorter run is the start of the same week. Between the steps time
 * passes as in `passTo`; `stepMinutes: 1` runs every minute.
 */
export async function simulateDays(tb: TestBot, days: number, script: SimStep[], o: { stepMinutes?: number } = {}): Promise<void> {
  if (!Number.isInteger(days) || days < 1) throw new Error("days must be a whole number of at least 1");
  const p = vnParts(tb.clock.now());
  const start = vnDate(p.y, p.m, p.d);
  const end = start.getTime() + days * DAY_MS;
  const steps = script
    .map((s, i) => ({ s, i, at: stepTime(start, s.at).getTime() }))
    .filter((x) => x.at < end)
    .sort((a, b) => a.at - b.at || a.i - b.i);
  const pass = (to: number): Promise<void> => (o.stepMinutes === 1 ? tb.run(to - tb.clock.now().getTime()) : passTo(tb, new Date(to), o.stepMinutes));
  for (const { s, at } of steps) {
    const now = tb.clock.now().getTime();
    // Sending what waited may run a little past the minute; only a step that moved the clock itself is a mistake.
    if (at < now - 5 * MINUTE_MS) throw new Error(`Step "${s.at}" comes after the clock already passed it (${new Date(now).toISOString()})`);
    if (at > now) await pass(at);
    await s.do(tb);
  }
  if (tb.clock.now().getTime() < end) await pass(end);
}

export type LoggedSend = { at: Date; message: OutgoingMessage };

export type SendLimits = {
  /** Sends allowed in any 60 s. */
  perMinute: number;
  /** Least time between two sends to one thread. */
  threadSpacingMs: number;
  /** Quiet hours ("23:30"–"06:00", Vietnam time) for family threads. */
  quietStart: string;
  quietEnd: string;
};

export type SendCheckId = "per-minute" | "thread-spacing" | "quiet-hours" | "family-approved-only";

/** One rule checked over every send of a run. `worst` is the busiest minute (per-minute) or the shortest gap in ms (thread-spacing). */
export type SendCheck = { id: SendCheckId; ok: boolean; offending: LoggedSend[]; worst?: number };

/**
 * Checks what a channel really sent against the outbox's promises, from the sends and their times alone:
 * - at most `perMinute` sends in any 60 s (the limiter's sliding window);
 * - no two sends to one family thread closer than `threadSpacingMs` (one second in the other threads);
 * - nothing to a family thread during quiet hours;
 * - family threads receive only the `approved` messages (thread and text), each at most once.
 */
export function checkSends(sends: LoggedSend[], limits: SendLimits, family: { threads: ReadonlySet<string>; approved: { threadId: string; text: string }[] }): SendCheck[] {
  const sorted = [...sends].sort((a, b) => a.at.getTime() - b.at.getTime());

  let busiest = 0;
  const crowded: LoggedSend[] = [];
  let from = 0;
  sorted.forEach((s, i) => {
    while (sorted[from] !== undefined && (sorted[from] as LoggedSend).at.getTime() <= s.at.getTime() - 60_000) from++;
    const n = i - from + 1;
    busiest = Math.max(busiest, n);
    if (n > limits.perMinute) crowded.push(s);
  });

  let shortest: number | undefined;
  const close: LoggedSend[] = [];
  const last = new Map<string, number>();
  for (const s of sorted) {
    const prev = last.get(s.message.threadId);
    if (prev !== undefined) {
      const gap = s.at.getTime() - prev;
      shortest = shortest === undefined ? gap : Math.min(shortest, gap);
      // Replies in an internal thread only wait for the one before (the outbox's REPLY_GAP_MS).
      const least = family.threads.has(s.message.threadId) ? limits.threadSpacingMs : Math.min(limits.threadSpacingMs, REPLY_GAP_MS);
      if (gap < least) close.push(s);
    }
    last.set(s.message.threadId, s.at.getTime());
  }

  const toFamily = sorted.filter((s) => family.threads.has(s.message.threadId));
  const late = toFamily.filter((s) => inQuietHours(s.at, limits.quietStart, limits.quietEnd));
  const left = [...family.approved];
  const unexpected = toFamily.filter((s) => {
    const k = left.findIndex((a) => a.threadId === s.message.threadId && a.text === s.message.text);
    if (k < 0) return true;
    left.splice(k, 1);
    return false;
  });

  return [
    { id: "per-minute", ok: crowded.length === 0, offending: crowded, worst: busiest },
    { id: "thread-spacing", ok: close.length === 0, offending: close, ...(shortest !== undefined ? { worst: shortest } : {}) },
    { id: "quiet-hours", ok: late.length === 0, offending: late },
    { id: "family-approved-only", ok: unexpected.length === 0, offending: unexpected },
  ];
}
