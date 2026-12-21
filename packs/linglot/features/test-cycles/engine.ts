import { vnDate, type Bi, type FeatureCtx, type FeatureDb, type Mode } from "@linglot/core";
import { addDays, vnDay, weekdayOf, type SessionRecord } from "../../src/domain/calendar.js";
import { StepLedger } from "../../src/domain/steps.js";
import { parseHm } from "../../src/domain/text.js";
import type { CycleTests, TestEntries } from "../../src/domain/tests.js";
import type { LinglotServices } from "../../src/services.js";
import { tellTeachers, type TellTeachers } from "../../src/teachers.js";
import type { TestCyclesSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "test-cycles";

/** A day's messages go out from `askAt` until this hour; nothing is started in the evening. */
const DAY_ENDS = "20:00";

export const modeOf = (ctx: Ctx, classId?: string): Mode => ctx.pack.modeOf(FEATURE_ID, classId);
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

// --- days -------------------------------------------------------------------------------------------------------------------------

export const ddmmOfDate = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
export const mondayOf = (date: string): string => addDays(date, 1 - weekdayOf(date));
const DAY_VI = ["", "thứ 2", "thứ 3", "thứ 4", "thứ 5", "thứ 6", "thứ 7", "chủ nhật"];
const DAY_EN = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
/** "thứ 6 ngày 25/12". */
export const dayText = (date: string): Bi => ({ vi: `${DAY_VI[weekdayOf(date)] ?? ""} ngày ${ddmmOfDate(date)}`, en: `${DAY_EN[weekdayOf(date)] ?? ""} ${ddmmOfDate(date)}` });

/** The Vietnam instant of `hm` on `date` (yyyy-mm-dd). */
export function atTime(date: string, hm: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hm);
  return vnDate(y, m, d, h, min);
}

/** In the hours of the day when this feature writes: from `askAt` to the evening. */
export function inHours(now: Date, askAt: string): boolean {
  const today = vnDay(now);
  return now.getTime() >= atTime(today, askAt).getTime() && now.getTime() < atTime(today, DAY_ENDS).getTime();
}

/**
 * A step due on `day` at `askAt`, run once. While the machine was off it still runs on one of the next two days, in the daytime;
 * after that it is recorded as skipped. True when it is this run's to do.
 */
export function claimDay(ctx: Ctx, key: string, day: string, askAt: string): boolean {
  const now = ctx.clock.now();
  const today = vnDay(now);
  if (today < day || today > addDays(day, 3) || !inHours(now, askAt)) return false;
  return ledgerOf(ctx).claim(key, { dueAt: atTime(day, askAt), until: atTime(addDays(day, 2), DAY_ENDS), now }) === "run";
}

/** Writes to the class's teachers; with nobody to write to, the operations group is told so, once a day per class. */
export function tell(ctx: Ctx, o: TellTeachers): void {
  const told = tellTeachers(ctx, o);
  if (!told.ok) ctx.pack.askOperations({ key: `${FEATURE_ID}:nobody:${o.classId}:${vnDay(ctx.clock.now())}`, feature: FEATURE_ID, classId: o.classId, text: told.reason });
}

// --- the tests of a course --------------------------------------------------------------------------------------------------------

/** The class's tests of one cycle, as a list: the midterm, and the final when it is another session. */
export type TestOfCycle = { which: Which; n: number; session?: SessionRecord; entries: TestEntries };
export function testsOf(ct: CycleTests): TestOfCycle[] {
  const out: TestOfCycle[] = [{ which: "midterm", n: ct.midtermN, ...(ct.midterm ? { session: ct.midterm } : {}), entries: ct.midtermEntries }];
  if (ct.midtermN !== ct.finalN) out.push({ which: "final", n: ct.finalN, ...(ct.final ? { session: ct.final } : {}), entries: ct.finalEntries });
  return out;
}

/** The cycles worth watching: the one the class is in and the one before it (a final moved past the last lesson, scores typed late). */
export function cyclesOf(ctx: Ctx, classId: string): number[] {
  const c = ctx.pack.tests.currentCycle(classId);
  if (c === undefined) return [];
  return c > 1 ? [c, c - 1] : [c];
}

export function cycleTestsOf(ctx: Ctx, classId: string, cycle: number): CycleTests {
  const { midtermAt, finalAt } = ctx.settings.get<TestCyclesSettings>(classId);
  return ctx.pack.tests.forCycle(classId, cycle, { midtermAt, finalAt, exam: (kind) => ctx.pack.exams.of(classId, cycle, kind) });
}

export const nowHeld = (s: SessionRecord | undefined, now: Date): s is SessionRecord => s !== undefined && s.startAt.getTime() <= now.getTime();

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
      const names = t.entries.missing.map((m) => m.name).join(", ");
      const miss = onlyMissing ? { vi: `; chưa có điểm: ${names}`, en: `; no score yet: ${names}` } : { vi: "", en: "" };
      vi.push(`- ${classId} (khóa ${cycle}), ${w.vi}, ${st.vi}${miss.vi}`);
      en.push(`- ${classId} (cycle ${cycle}), ${w.en}, ${st.en}${miss.en}`);
    }
  }
  if (vi.length === 0) return { vi: "Không có lớp nào đang thiếu điểm kiểm tra.", en: "No class is missing test scores." };
  return { vi: ["Bài kiểm tra giữa kỳ và cuối kỳ:", ...vi].join("\n"), en: ["Midterm and final tests:", ...en].join("\n") };
}
