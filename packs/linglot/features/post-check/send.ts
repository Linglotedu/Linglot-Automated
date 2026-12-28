import { biText, isoWeekVn, vnParts } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { addDays, atTime, vnDay } from "../../src/domain/calendar.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import type { What } from "./check.js";
import { DAY, FEATURE_ID, HOUR, ledgerOf, MIN, modeOf, settingsOf, type Ctx } from "./engine.js";
import { limitOf, tableOf } from "./table.js";
import { cutOff, stillLooking, watchingSince } from "./take.js";

/** A table waits so long at most for posts nobody has looked at yet, and is not sent at all once its window has closed. */
const WAIT_MS = HOUR;
const WINDOW_MS = 3 * HOUR;
/** One missed in the last day and a half is recorded as skipped (the morning message names it); older ones are not looked at. */
const SKIP_LOOKBACK_MS = 36 * HOUR;
/** Days off move a table by so many days at most. */
const MOVED_DAYS = 6;
/** The first part of a table's key in the step ledger: the control room names it in words. */
const STEP: Record<What, string> = { "homework-plan": "sunday", "stats-reports": "monday" };
/** The note of a first table with something missing: only then there is another one in the evening. */
const MISSING = "missing";

/** The day itself, or the next one that is no day off for the centre: one on which half of its classes are off. A week without any has no table. */
function workingDay(ctx: Ctx, day: string): string | undefined {
  const classes = ctx.pack.classes.list({ status: "active" });
  const off = (date: string): boolean => classes.length > 0 && classes.filter((c) => ctx.pack.classes.offOn(c.id, date)).length * 2 >= classes.length;
  for (let n = 0; n <= MOVED_DAYS; n++) if (!off(addDays(day, n))) return addDays(day, n);
  return undefined;
}

/** Every minute: the table of the coming week on Sunday, the one of the week that ended on Monday, and each once more in the evening when something was missing. */
export async function sendTables(ctx: Ctx): Promise<void> {
  const since = watchingSince(ctx);
  if (modeOf(ctx) === "off" || since === undefined) return;
  const now = ctx.clock.now();
  const set = settingsOf(ctx);
  for (const what of ["homework-plan", "stats-reports"] as const) {
    for (const days of [-14, -7, 0, 7]) {
      const week = isoWeekVn(atTime(addDays(mondayOfIsoWeek(isoWeekVn(now)), days), "12:00"));
      const limit = limitOf(set, what, week);
      if (now < limit || now.getTime() - limit.getTime() > (MOVED_DAYS + 1) * DAY + WINDOW_MS + SKIP_LOOKBACK_MS) continue;
      const day = workingDay(ctx, vnDay(limit));
      if (day === undefined) continue;
      const { hh, mm } = vnParts(limit);
      const dueAt = new Date(atTime(day, `${hh}:${String(mm).padStart(2, "0")}`).getTime() + set.afterMinutes * MIN);
      // What was due before he began to watch the groups is not his to send.
      if (dueAt < since) continue;
      const key = `${STEP[what]}:${week}`;
      await sendOnce(ctx, { what, week, key, dueAt, again: false });
      const evening = atTime(day, set.again);
      const first = ctx.db.prepare(`SELECT note FROM f_post_check_steps WHERE "key" = ? AND state = 'done'`).get(key) as { note: string | null } | undefined;
      if (first?.note === MISSING && evening > dueAt) await sendOnce(ctx, { what, week, key: `${STEP[what]}-again:${week}`, dueAt: evening, again: true });
    }
  }
}

/** One table to the operations group, once whatever the restarts. */
async function sendOnce(ctx: Ctx, s: { what: What; week: string; key: string; dueAt: Date; again: boolean }): Promise<void> {
  const now = ctx.clock.now();
  const until = new Date(s.dueAt.getTime() + WINDOW_MS);
  if (now < s.dueAt || now.getTime() >= until.getTime() + SKIP_LOOKBACK_MS) return;
  if (now < until && (cutOff(ctx) || (now.getTime() < s.dueAt.getTime() + WAIT_MS && stillLooking(ctx, s.dueAt)))) return;
  const ledger = ledgerOf(ctx);
  if (ledger.claim(s.key, { dueAt: s.dueAt, until, now }) !== "run") return;
  try {
    const threadId = ctx.pack.pinned().controlGroupId;
    const table = threadId === undefined ? undefined : await tableOf(ctx, s);
    if (threadId !== undefined && table) ctx.send({ threadId, threadKind: "group", ...biText(table.text), images: [table.image] }, { idempotencyKey: `${FEATURE_ID}:${s.key}`, priority: 1, deadline: until });
    ledger.finish(s.key, "done", table?.missing === true ? MISSING : undefined);
  } catch (err) {
    ledger.finish(s.key, "failed", msgOf(err));
    ctx.log.error({ key: s.key, err: msgOf(err) }, "the table of the main groups was not made");
  }
}

/** A table still queued when its window closed is cancelled before it is sent, and its step recorded as skipped. */
export function onSendLate(ctx: Ctx, outboxId: string): void {
  const row = ctx.db.prepare("SELECT feature, idempotency_key AS key, state FROM outbox WHERE id = ?").get(outboxId) as { feature: string; key: string; state: string } | undefined;
  if (row?.feature !== FEATURE_ID || row.state !== "queued" || !ctx.pack.cancelQueued(outboxId, FEATURE_ID, "past its window: not posted")) return;
  ledgerOf(ctx).markSkipped(row.key.slice(FEATURE_ID.length + 1).replace(/#\d+$/u, ""), "still queued when its window closed: not posted");
}
