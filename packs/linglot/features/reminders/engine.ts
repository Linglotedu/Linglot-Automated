import { vnParts, type Bi, type FeatureCtx, type FeatureDb, type Mode } from "@linglot/core";
import type { SessionRecord } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { StepLedger } from "../../src/domain/steps.js";
import type { LinglotServices } from "../../src/services.js";
import type { RemindersSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "reminders";
export const SOON_ACTION = "reminder.sessionSoon";

const MIN = 60_000;
const HOUR = 3_600_000;

export const modeOf = (ctx: Ctx, classId?: string): Mode => ctx.pack.modeOf(FEATURE_ID, classId);
export const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** One ledger per database handle, so the steps this run of the bot claimed are known to it until they finish. */
const ledgers = new WeakMap<FeatureDb, StepLedger>();
export function ledgerOf(ctx: Ctx): StepLedger {
  let l = ledgers.get(ctx.db);
  if (!l) {
    l = new StepLedger(ctx.db, "f_reminders_steps", { clock: ctx.clock, log: ctx.log });
    ledgers.set(ctx.db, l);
  }
  return l;
}

export const soonKey = (sessionId: string): string => `soon:${sessionId}`;

/** The reminder before a session: `soonBeforeMin` minutes before it, until it starts. */
export function soonWindow(set: RemindersSettings, s: Pick<SessionRecord, "startAt">): { dueAt: Date; until: Date } {
  return { dueAt: new Date(s.startAt.getTime() - set.soonBeforeMin * MIN), until: s.startAt };
}

const pad = (n: number): string => String(n).padStart(2, "0");
export const hhmm = (d: Date): string => `${pad(vnParts(d).hh)}:${pad(vnParts(d).mm)}`;

/** One alert per class per day: nothing is posted to a class that has no single main group, and the management is told why (not in shadow). */
function alertNoMain(ctx: Ctx, classId: string, what: Bi, why: Bi, mode: Mode, now: Date): void {
  if (mode === "shadow") return;
  const day = `${vnParts(now).y}-${pad(vnParts(now).m)}-${pad(vnParts(now).d)}`;
  ctx.pack.alert({
    level: "warn",
    key: `reminders-no-main:${classId}:${day}`,
    titleVi: `Lớp ${classId} không có đúng một nhóm chính nên Linglot không nhắc được`,
    detailVi: `Linglot không đăng ${what.vi} vào nhóm của lớp ${classId}. ${why.vi}`,
    titleEn: `Class ${classId} has no single main group, so Linglot cannot remind it`,
    detailEn: `Linglot did not post ${what.en} to class ${classId}'s groups. ${why.en}`,
  });
}

async function remindClass(ctx: Ctx, cls: ClassRecord, set: RemindersSettings, now: Date, mode: Mode): Promise<void> {
  const ledger = ledgerOf(ctx);
  // Planned sessions only: a cancelled or superseded one (a changed timetable) gets nothing. Sessions that began up to two hours ago are
  // still looked at, so a reminder missed while the bot was down is recorded as skipped.
  const sessions = ctx.pack.calendar.list(cls.id, new Date(now.getTime() - 2 * HOUR), new Date(now.getTime() + set.soonBeforeMin * MIN + 1), { status: ["planned"] });
  for (const s of sessions) {
    // A session that was added after it started was never due for a reminder.
    if (s.createdAt.getTime() >= s.startAt.getTime()) continue;
    const key = soonKey(s.id);
    if (ledger.claim(key, { ...soonWindow(set, s), now }) !== "run") continue;
    const main = ctx.pack.classes.mainGroupOf(cls.id);
    if (!main.ok) {
      ledger.finish(key, "failed", main.reason.en);
      alertNoMain(ctx, cls.id, { vi: `tin nhắc buổi học ${hhmm(s.startAt)}`, en: `the reminder of the ${hhmm(s.startAt)} lesson` }, main.reason, mode, now);
      continue;
    }
    try {
      const out = await ctx.pack.run({ action: SOON_ACTION, args: { sessionId: s.id }, requester: { kind: "scheduler" }, reason: `${SOON_ACTION} ${s.id}` });
      if (out.status === "awaiting_confirmation" || out.status === "done" || out.status === "duplicate") ledger.finish(key, "done", out.status);
      else {
        ledger.finish(key, "failed", out.messageEn ?? out.status);
        ctx.log.warn({ key, status: out.status, message: out.messageEn }, "reminder was not started");
      }
    } catch (err) {
      ledger.finish(key, "failed", msgOf(err));
      throw err;
    }
  }
}

/**
 * Once a minute: the reminder before each lesson of every class. The list comes from the calendar each time, so a cancelled or
 * moved session is never reminded at its old time. Each step is claimed in the ledger first: it runs once whatever the restarts, and
 * one whose window closed is skipped, not run late.
 */
export async function tick(ctx: Ctx): Promise<void> {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  const now = ctx.clock.now();
  for (const cls of ctx.pack.classes.list({ status: "active" })) {
    try {
      await remindClass(ctx, cls, ctx.settings.get<RemindersSettings>(cls.id), now, mode);
    } catch (err) {
      ctx.log.error({ classId: cls.id, err: msgOf(err) }, "lesson reminder failed");
    }
  }
}
