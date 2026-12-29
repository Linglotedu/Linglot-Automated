import type { FeatureDb } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { addDays, vnDay } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { correctPlan } from "../../src/plan-file.js";
import { linesFor, parsePlanTab, statsHeaderProblems, type PlanWeek } from "../../src/sheets/plan-tab.js";
import { calmNow, tellTeachers } from "../../src/teachers.js";
import { calledOff, copyNextWeek, copyWindow, render } from "./copy.js";
import { atTime, copyKey, FEATURE_ID, ledgerOf, modeOf, PLAN_TAB, settingsOf, thisMonday, type Ctx } from "./engine.js";
import { dropOldWeeks, follow, followed, hashOf, readAgain, stillOpen } from "./follow.js";
import { comparePosts, postedSince, postsToCompare, readPictures } from "./posted.js";

/** The statistics tab goes by one of these names. */
const STATS_TABS = ["thong ke bai tap", "tro giang"];
/** A write that failed is tried again this long after its last try. */
const RETRY_AFTER_MS = 10 * 60_000;
/** This many readings in a row fail before the management is told (once a day). */
const FAILURES_TOLD = 6;

/** The student list, which the registry reads: a change in it, still there at the next reading, has the whole class read again. */
const LIST_TAB = "danh sach";

type Seen = { at: number; failures: number; statsDay?: string; /** `settled`: as two readings in a row showed it. */ list?: { settled: string; seen: string } };
/** When each class's file was last read by this run of the bot: after a restart every file is read again. */
const seen = new WeakMap<FeatureDb, Map<string, Seen>>();

function seenOf(ctx: Ctx): Map<string, Seen> {
  const mine = seen.get(ctx.db) ?? new Map<string, Seen>();
  seen.set(ctx.db, mine);
  return mine;
}

/** The class has another file: its first good reading counts as new. */
export const forgetReading = (ctx: Ctx, classId: string): void => void seenOf(ctx).delete(classId);

/** Reads the class's file at once. False when it could not be read. */
export async function readNow(ctx: Ctx, classId: string): Promise<boolean> {
  const cls = ctx.pack.classes.get(classId);
  if ((cls?.sheetId ?? "") === "") return false;
  return readOne(ctx, cls as ClassRecord, seenOf(ctx));
}

/**
 * Once a minute: the class files whose reading is due (every 10 minutes each, a few per minute so Google's limit is never near),
 * the new week on Sunday, the pictures teachers posted, and what has to be asked about the files.
 */
export async function tick(ctx: Ctx): Promise<void> {
  await retryWrites(ctx);
  if (modeOf(ctx) === "off") return;
  const mine = seenOf(ctx);
  const classes = ctx.pack.classes.list({ status: "active" }).filter((c) => (c.sheetId ?? "") !== "");
  await each(ctx, classes, (cls) => readPictures(ctx, cls));
  const now = ctx.clock.now();
  const all = classes.map((cls) => ({ cls, every: settingsOf(ctx, cls.id).readEveryMinutes, last: mine.get(cls.id)?.at ?? 0 }));
  const share = Math.ceil(all.reduce((sum, x) => sum + 1 / x.every, 0));
  const due = all.filter((x) => now.getTime() - x.last >= x.every * 60_000).sort((a, b) => a.last - b.last);
  // A teacher posts the plan right after writing it: it is held against the file as it is now, not as it was minutes ago.
  const posted = all.filter((x) => postedSince(ctx, x.cls.id, new Date(x.last)));
  for (const { cls } of new Set([...posted, ...due.slice(0, share)])) {
    const before = mine.get(cls.id)?.list?.settled;
    await readOne(ctx, cls, mine);
    const after = mine.get(cls.id)?.list?.settled;
    // Changed, or readable for the first time (just shared, or after a restart): the whole class is read.
    if (after !== before) await ctx.pack.run({ action: "class.read", args: { classId: cls.id }, requester: { kind: "scheduler" }, reason: "the class's file is new or its student list changed" });
  }
  await each(ctx, classes, (cls) => ask(ctx, cls, mine.get(cls.id)));
}

/** Writes into the classes' files that failed, of whichever feature: each is held to its own feature's mode. */
async function retryWrites(ctx: Ctx): Promise<void> {
  try {
    const now = ctx.clock.now().getTime();
    if (ctx.pack.sheets.pending().some((w) => now - w.updatedAt.getTime() >= RETRY_AFTER_MS)) await ctx.pack.sheets.retry();
  } catch (err) {
    ctx.log.error({ err: msgOf(err) }, "weekly-plan step failed");
  }
}

/** One class's trouble does not keep the others waiting. */
async function each(ctx: Ctx, classes: readonly ClassRecord[], step: (cls: ClassRecord) => void | Promise<void>): Promise<void> {
  for (const cls of classes) {
    try {
      await step(cls);
    } catch (err) {
      ctx.log.error({ classId: cls.id, err: msgOf(err) }, "weekly-plan step failed");
    }
  }
}

async function readOne(ctx: Ctx, cls: ClassRecord, mine: Map<string, Seen>): Promise<boolean> {
  const now = ctx.clock.now();
  const s = mine.get(cls.id) ?? { at: 0, failures: 0 };
  mine.set(cls.id, s);
  s.at = now.getTime();
  try {
    await readClass(ctx, cls, s);
    s.failures = 0;
    return true;
  } catch (err) {
    s.failures++;
    ctx.log.warn({ classId: cls.id, err: msgOf(err), failures: s.failures }, "the class's file could not be read or followed");
    // The copy whose time passed meanwhile is recorded as skipped.
    const w = copyWindow(ctx, cls.id);
    if (w !== undefined && now.getTime() >= w.until.getTime()) ledgerOf(ctx).claim(copyKey(cls.id, w.week), { dueAt: w.dueAt, until: w.until, now });
    if (s.failures !== FAILURES_TOLD || modeOf(ctx) === "shadow") return false;
    ctx.pack.alert({
      level: "warn",
      key: `plan-file:${cls.id}:${vnDay(now)}`,
      titleVi: `Không đọc được file của lớp ${cls.id}`,
      detailVi: `Vinh không mở được bảng tính của lớp ${cls.id} đã ${s.failures} lần liền (${msgOf(err)}), nên đang theo kế hoạch đọc được lần trước. Kiểm tra bảng tính còn chia sẻ cho tài khoản của bot không; Vinh vẫn tự thử lại.`,
      titleEn: `The file of class ${cls.id} cannot be read`,
      detailEn: `Vinh could not open the spreadsheet of class ${cls.id} ${s.failures} times in a row (${msgOf(err)}), so the plan last read is still followed. Check that the sheet is still shared with the bot's account; Vinh keeps trying.`,
    });
    return false;
  }
}

async function readClass(ctx: Ctx, cls: ClassRecord, s: Seen): Promise<void> {
  const now = ctx.clock.now();
  const today = vnDay(now);
  const own = ctx.pack.sheets.ownTab(cls.id);
  // Once a day, and again while what it showed today waits to be asked.
  const withStats = s.statsDay !== today || ctx.pack.sheetProblems.unsaid(cls.id).some((p) => p.key.startsWith("stats-") && vnDay(p.notedAt) === today);
  const names = [PLAN_TAB, own, LIST_TAB, ...(withStats ? STATS_TABS : [])];
  let tabs = await ctx.pack.sheets.readTabs(cls.id, names);
  if (!tabs) return;
  // What was said in the chat and is not in the plan yet (Google was away, or the week was written after it) is put there first.
  if ((await correctPlan(ctx, cls.id, tabs)).days.length > 0) tabs = (await ctx.pack.sheets.readTabs(cls.id, names)) ?? tabs;
  const list = hashOf(tabs.get(LIST_TAB)?.rows ?? []);
  s.list = { settled: s.list === undefined || s.list.seen === list ? list : s.list.settled, seen: list };
  const plan = (tab: string): ReturnType<typeof parsePlanTab> => parsePlanTab(tabs.get(tab)?.rows ?? [], today, { cancelled: calledOff(ctx, cls.id), joined: tabs.get(tab)?.joined ?? [] });
  const [people, copies] = [plan(PLAN_TAB), plan(own)];
  // The teachers' tab counts; Vinh's own copy only for a week they have not written there.
  const weeks: PlanWeek[] = [...people.weeks, ...copies.weeks.filter((w) => !people.weeks.some((p) => p.monday === w.monday))].sort((a, b) => a.monday.localeCompare(b.monday));

  // Nobody said when the class began: the file does, when the first lesson in it is lesson 1.
  const first = people.weeks.flatMap((w) => w.days).filter((d) => d.lessons.length > 0).sort((a, b) => a.date.localeCompare(b.date))[0];
  if (cls.startDate === undefined && first?.lessons[0]?.n === 1) ctx.pack.classes.workOut(cls.id, "startDate", first.date, FEATURE_ID);

  const stats = STATS_TABS.map((t) => tabs.get(t)).find((t) => t !== undefined);
  s.statsDay = today;
  const oldest = addDays(thisMonday(now), -7 * settingsOf(ctx, cls.id).checkWeeksBack);
  const wrong = [...people.problems, ...(stats ? statsHeaderProblems(stats.rows, people.weeks, today) : [])].filter((p) => p.monday >= oldest);
  for (const p of wrong) ctx.pack.sheetProblems.note({ classId: cls.id, key: p.key, text: p.text });

  const coming = weeks.filter((w) => w.monday >= thisMonday(now));
  const posts = postsToCompare(ctx, cls.id, thisMonday(now), new Date(s.at));
  for (const w of coming) await follow(ctx, cls, w, weeks, posts.has(w.monday));
  const lastWeek = weeks.find((w) => w.monday === addDays(thisMonday(now), -7));
  if (lastWeek !== undefined) await readAgain(ctx, cls, lastWeek, weeks);
  // What the file has answered meanwhile is not asked any more. (Of the statistics tab only when it was read.)
  const open = new Set([...wrong.map((p) => p.key), ...comparePosts(ctx, cls, posts)]);
  const days = coming.flatMap((w) => followed(ctx, cls.id, w.monday) ?? []);
  ctx.pack.sheetProblems.dropUnsaid(cls.id, (key) => (/^plan-(?:change|no-)/u.test(key) ? !stillOpen(key, days) : !open.has(key) && (withStats || !key.startsWith("stats-"))));
  dropOldWeeks(ctx, cls.id);
  await copyNextWeek(ctx, cls, weeks, people.weeks.at(-1)?.col);
}

/** A question about a day or a week that is over (it came up in trial mode, or at night) is not worth asking any more. */
function isPast(key: string, today: string): boolean {
  const m = /^plan-(change|no-time|post|no-lesson):(\d{4}-\d{2}-\d{2})/u.exec(key);
  if (!m) return false;
  return (m[1] === "change" || m[1] === "no-time" ? (m[2] as string) : addDays(m[2] as string, 6)) < today;
}

/**
 * What looks wrong or unclear in the class's file, all in one message to its teachers, each thing once ever, and only when the next
 * reading of the file (`read`) still shows it: a teacher may be in the middle of writing. Only within its own hours and at a good
 * moment (`calmNow`); what is found meanwhile joins the same message.
 */
function ask(ctx: Ctx, cls: ClassRecord, read: Seen | undefined): void {
  const now = ctx.clock.now();
  const today = vnDay(now);
  if (read === undefined || read.failures > 0) return;
  // A change was seen by two readings, or posted, before it was noted (`follow`).
  const open = ctx.pack.sheetProblems.unsaid(cls.id).filter((p) => (p.notedAt.getTime() < read.at || p.key.startsWith("plan-change:")) && !isPast(p.key, today));
  const lines = linesFor(open);
  const first = lines[0];
  if (!first || !calmNow(ctx, cls.id)) return;
  const set = settingsOf(ctx, cls.id);
  if (now.getTime() < atTime(today, set.askFrom).getTime() || now.getTime() >= atTime(today, set.askUntil).getTime()) return;
  const many = lines.length > 1;
  const text = render(ctx, cls, "plan-questions", { one: many ? "" : first, many, list: lines.map((l) => ({ text: l })) });
  const told = tellTeachers(ctx, { key: `${FEATURE_ID}:ask:${cls.id}:${hashOf(open.map((p) => p.key))}`, classId: cls.id, text, orOperations: true });
  // In trial mode it was only drafted: it is still to be said once the feature really runs.
  if ((!told.ok || !told.send.dropped) && modeOf(ctx, cls.id) !== "shadow") ctx.pack.sheetProblems.said(cls.id, open.map((p) => p.key));
}
