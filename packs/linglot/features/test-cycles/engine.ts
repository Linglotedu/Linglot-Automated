import { biText, vnDate, type Bi, type FeatureCtx, type FeatureDb, type Mode } from "@linglot/core";
import { addDays, vnDay, type SessionRecord } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { StepLedger } from "../../src/domain/steps.js";
import { parseHm } from "../../src/domain/text.js";
import type { CycleTests, TestEntries } from "../../src/domain/tests.js";
import type { LinglotServices } from "../../src/services.js";
import type { TestCyclesSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "test-cycles";

const MIN = 60_000;
const HOUR = 3_600_000;
/** A step missed in the last day and a half is still recorded as skipped (the morning message names it). */
const SKIP_LOOKBACK_MS = 36 * HOUR;
/** The reminder and the cycle line may go for this long after their time; later they are skipped, never sent late. */
const WINDOW_MS = 10 * HOUR;

export const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
export const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** One ledger per database handle, so the steps this run of the bot claimed are known to it until they finish. */
const ledgers = new WeakMap<FeatureDb, StepLedger>();
export function ledgerOf(ctx: Ctx): StepLedger {
  let l = ledgers.get(ctx.db);
  if (!l) {
    l = new StepLedger(ctx.db, "f_test_cycles_steps", { clock: ctx.clock, log: ctx.log });
    ledgers.set(ctx.db, l);
  }
  return l;
}

export type Which = "midterm" | "final";
const WORDS: Record<Which, Bi> = { midterm: { vi: "giữa kỳ", en: "midterm" }, final: { vi: "cuối kỳ", en: "final" } };
export const wordOf = (w: Which): Bi => WORDS[w];

/** Ledger keys (also the sends' idempotency keys, after the feature id): `<step>:<classId>:<sessionId|cycle>`. */
export const tellKey = (w: Which, classId: string, sessionId: string): string => `tell-${w}:${classId}:${sessionId}`;
export const remindKey = (w: Which, classId: string, sessionId: string): string => `remind-${w}:${classId}:${sessionId}`;
export const cycleKey = (classId: string, cycle: number): string => `cycle:${classId}:${cycle}`;

export const ddmmOfDate = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

/** The Vietnam instant of `hm` on `date` (yyyy-mm-dd). */
export function atTime(date: string, hm: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hm);
  return vnDate(y, m, d, h, min);
}

/** The class's tests of one cycle, as a list: the midterm, and the final when it is another session. */
export type TestOfCycle = { which: Which; n: number; session?: SessionRecord; entries: TestEntries };
export function testsOf(ct: CycleTests): TestOfCycle[] {
  const out: TestOfCycle[] = [{ which: "midterm", n: ct.midtermN, ...(ct.midterm ? { session: ct.midterm } : {}), entries: ct.midtermEntries }];
  if (ct.midtermN !== ct.length) out.push({ which: "final", n: ct.length, ...(ct.final ? { session: ct.final } : {}), entries: ct.finalEntries });
  return out;
}

/** The cycles worth watching: the one the class is in and the one before it (a final's reminder and line come days later). */
function cyclesOf(ctx: Ctx, classId: string): number[] {
  const c = ctx.pack.tests.currentCycle(classId);
  if (c === undefined) return [];
  return c > 1 ? [c, c - 1] : [c];
}

export const cycleTestsOf = (ctx: Ctx, classId: string, cycle: number): CycleTests => ctx.pack.tests.forCycle(classId, cycle, { midtermAt: ctx.settings.get<TestCyclesSettings>(classId).midtermAt });

const nowHeld = (s: SessionRecord | undefined, now: Date): s is SessionRecord => s !== undefined && s.startAt.getTime() <= now.getTime();
const tooOld = (now: Date, until: Date): boolean => now.getTime() >= until.getTime() + SKIP_LOOKBACK_MS;

/** What one test looks like to a reader: not in the calendar, still ahead, or held with its scores and comments. */
export function testState(t: TestOfCycle, students: number, now: Date): Bi {
  if (!t.session) return { vi: `buổi ${t.n}: chưa có trong lịch`, en: `session ${t.n}: not in the timetable yet` };
  const date = ddmmOfDate(t.session.date);
  if (!nowHeld(t.session, now)) return { vi: `buổi ${t.n} (${date}): sắp tới`, en: `session ${t.n} (${date}): coming up` };
  return {
    vi: `buổi ${t.n} (${date}): điểm ${t.entries.scores}/${students}, nhận xét ${t.entries.comments}/${students}`,
    en: `session ${t.n} (${date}): scores ${t.entries.scores}/${students}, comments ${t.entries.comments}/${students}`,
  };
}

// --- told two sessions before ---------------------------------------------------------------------------------------------------

/** The GV is told `tellBefore` sessions ahead of the midterm and of the final, `tellMinutesBefore` minutes before that session starts. */
function tellStep(ctx: Ctx, cls: ClassRecord, set: TestCyclesSettings, now: Date): void {
  const gv = ctx.pack.people.gvOf(cls.id);
  const ledger = ledgerOf(ctx);
  for (const cycle of cyclesOf(ctx, cls.id)) {
    const ct = cycleTestsOf(ctx, cls.id, cycle);
    for (const t of testsOf(ct)) {
      const tellN = t.n - set.tellBefore;
      if (tellN < 1 || !t.session || t.session.startAt.getTime() <= now.getTime()) continue;
      const at = ctx.pack.tests.sessionAt(cls.id, cycle, tellN);
      if (!at) continue;
      const until = at.startAt;
      const dueAt = new Date(until.getTime() - set.tellMinutesBefore * MIN);
      if (now.getTime() < dueAt.getTime() || tooOld(now, until)) continue;
      const key = tellKey(t.which, cls.id, at.id);
      if (ledger.claim(key, { dueAt, until, now }) !== "run") continue;
      try {
        if (gv === undefined) {
          ledger.finish(key, "failed", "the class has no GV");
          continue;
        }
        const b = ctx.templates.both("before", { classId: cls.id, n: tellN, left: set.tellBefore, kind: wordOf(t.which), testN: t.n, date: ddmmOfDate(t.session.date) });
        ctx.send({ threadId: gv, threadKind: "user", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:${key}`, priority: 1, deadline: until });
        ledger.finish(key, "done");
      } catch (err) {
        ledger.finish(key, "failed", msgOf(err));
        ctx.log.error({ key, err: msgOf(err) }, "test notice failed");
      }
    }
  }
}

// --- scores missing after a test --------------------------------------------------------------------------------------------------

/** `remindAfterDays` after a test, at `remindAt`: one reminder to the GV when not every student has a test score. */
function remindStep(ctx: Ctx, cls: ClassRecord, set: TestCyclesSettings, now: Date): void {
  const gv = ctx.pack.people.gvOf(cls.id);
  const ledger = ledgerOf(ctx);
  for (const cycle of cyclesOf(ctx, cls.id)) {
    const ct = cycleTestsOf(ctx, cls.id, cycle);
    for (const t of testsOf(ct)) {
      if (!nowHeld(t.session, now) || t.entries.missing.length === 0) continue;
      const dueAt = atTime(addDays(vnDay(t.session.startAt), set.remindAfterDays), set.remindAt);
      const until = new Date(dueAt.getTime() + WINDOW_MS);
      if (now.getTime() < dueAt.getTime() || tooOld(now, until)) continue;
      const key = remindKey(t.which, cls.id, t.session.id);
      if (ledger.claim(key, { dueAt, until, now }) !== "run") continue;
      try {
        if (gv === undefined) {
          ledger.finish(key, "failed", "the class has no GV");
          continue;
        }
        const b = ctx.templates.both("scores-missing", {
          classId: cls.id,
          kind: wordOf(t.which),
          n: t.n,
          date: ddmmOfDate(t.session.date),
          entered: t.entries.scores,
          total: ct.students,
          names: t.entries.missing.map((m) => m.name).join(", "),
        });
        ctx.send({ threadId: gv, threadKind: "user", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:${key}`, priority: 2, deadline: until });
        ledger.finish(key, "done");
      } catch (err) {
        ledger.finish(key, "failed", msgOf(err));
        ctx.log.error({ key, err: msgOf(err) }, "test scores reminder failed");
      }
    }
  }
}

// --- the end of the cycle (Điều 8.3, 18) ----------------------------------------------------------------------------------------

/**
 * `reportAfterDays` after the cycle's last test, at `remindAt`: one line for BQL in the control group (tests held, scores and
 * comments entered) and the cycle written once. Facts only; no amount. In shadow the line is a draft and nothing is stored.
 */
function cycleStep(ctx: Ctx, cls: ClassRecord, set: TestCyclesSettings, now: Date, mode: Mode): void {
  const ledger = ledgerOf(ctx);
  for (const cycle of cyclesOf(ctx, cls.id)) {
    const ct = cycleTestsOf(ctx, cls.id, cycle);
    const tests = testsOf(ct);
    const last = tests.at(-1)?.session;
    if (!nowHeld(last, now)) continue;
    const dueAt = atTime(addDays(vnDay(last.startAt), set.reportAfterDays), set.remindAt);
    const until = new Date(dueAt.getTime() + WINDOW_MS);
    if (now.getTime() < dueAt.getTime() || tooOld(now, until)) continue;
    const key = cycleKey(cls.id, cycle);
    if (ledger.claim(key, { dueAt, until, now }) !== "run") continue;
    try {
      const held = tests.filter((t) => nowHeld(t.session, now));
      const complete = held.length === tests.length && held.every((t) => t.entries.scores === ct.students && t.entries.comments === ct.students);
      if (mode !== "shadow") {
        ctx.pack.tests.close({
          classId: cls.id,
          cycle,
          ...(ct.midterm ? { midtermSessionId: ct.midterm.id } : {}),
          ...(ct.final ? { finalSessionId: ct.final.id } : {}),
          students: ct.students,
          midtermScores: ct.midtermEntries.scores,
          finalScores: ct.finalEntries.scores,
          comments: ct.midtermEntries.comments + ct.finalEntries.comments,
        });
      }
      const control = ctx.pack.pinned().controlGroupId;
      if (control === undefined) {
        ledger.finish(key, "failed", "no control group");
        continue;
      }
      const lines: Bi[] = tests.map((t) => {
        const st = testState(t, ct.students, now);
        const w = wordOf(t.which);
        return { vi: `- ${w.vi}, ${st.vi}`, en: `- ${w.en}, ${st.en}` };
      });
      const state: Bi = complete ? { vi: "đủ điểm và nhận xét", en: "scores and comments complete" } : { vi: "chưa đủ điểm hoặc nhận xét", en: "scores or comments not complete" };
      const b = ctx.templates.both("cycle-line", { classId: cls.id, cycle, held: held.length, expected: tests.length, students: ct.students, lines, state });
      ctx.send({ threadId: control, threadKind: "group", ...biText(b) }, { idempotencyKey: `${FEATURE_ID}:${key}`, priority: 2, deadline: until });
      ledger.finish(key, "done");
    } catch (err) {
      ledger.finish(key, "failed", msgOf(err));
      ctx.log.error({ key, err: msgOf(err) }, "test cycle line failed");
    }
  }
}

/** The answer of `tests.status`: each class's current cycle, its tests with dates and what was entered. */
export function statusText(ctx: Ctx, classes: string[], onlyMissing: boolean): Bi {
  const now = ctx.clock.now();
  const vi: string[] = [];
  const en: string[] = [];
  for (const classId of classes) {
    const cycle = ctx.pack.tests.currentCycle(classId);
    if (cycle === undefined) {
      if (!onlyMissing) {
        vi.push(`- ${classId}: chưa có lịch học để tính bài kiểm tra`);
        en.push(`- ${classId}: no timetable yet to place the tests`);
      }
      continue;
    }
    const ct = cycleTestsOf(ctx, classId, cycle);
    const tests = testsOf(ct);
    const open = tests.filter((t) => nowHeld(t.session, now) && t.entries.missing.length > 0);
    if (onlyMissing && open.length === 0) continue;
    for (const t of onlyMissing ? open : tests) {
      const w = wordOf(t.which);
      const st = testState(t, ct.students, now);
      const miss = onlyMissing ? { vi: `; chưa có điểm: ${t.entries.missing.map((m) => m.name).join(", ")}`, en: `; no score yet: ${t.entries.missing.map((m) => m.name).join(", ")}` } : { vi: "", en: "" };
      vi.push(`- ${classId} (khóa ${cycle}), ${w.vi}, ${st.vi}${miss.vi}`);
      en.push(`- ${classId} (cycle ${cycle}), ${w.en}, ${st.en}${miss.en}`);
    }
  }
  if (vi.length === 0) return { vi: "Không có lớp nào đang thiếu điểm kiểm tra.", en: "No class is missing test scores." };
  return { vi: ["Bài kiểm tra giữa kỳ và cuối kỳ:", ...vi].join("\n"), en: ["Midterm and final tests:", ...en].join("\n") };
}

/** Once a minute: each class's notice before a test, the scores reminder and the end-of-cycle line. */
export function tick(ctx: Ctx): void {
  const mode = modeOf(ctx);
  if (mode === "off") return;
  const now = ctx.clock.now();
  for (const cls of ctx.pack.classes.list({ status: "active" })) {
    const set = ctx.settings.get<TestCyclesSettings>(cls.id);
    for (const [name, step] of [
      ["notice", () => tellStep(ctx, cls, set, now)],
      ["reminder", () => remindStep(ctx, cls, set, now)],
      ["cycle line", () => cycleStep(ctx, cls, set, now, mode)],
    ] as const) {
      try {
        step();
      } catch (err) {
        ctx.log.error({ classId: cls.id, err: msgOf(err) }, `test ${name} step failed`);
      }
    }
  }
}
