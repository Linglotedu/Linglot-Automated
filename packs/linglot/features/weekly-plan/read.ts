import type { FeatureDb } from "@linglot/core";
import { msgOf } from "../../src/common.js";
import { addDays, vnDay } from "../../src/domain/calendar.js";
import type { ClassRecord } from "../../src/domain/classes.js";
import { correctPlan } from "../../src/plan-file.js";
import { parsePlanTab, statsHeaderProblems, type PlanWeek } from "../../src/sheets/plan-tab.js";
import { tellTeachers } from "../../src/teachers.js";
import { calledOff, copyNextWeek, copyWindow, render } from "./copy.js";
import { atTime, copyKey, FEATURE_ID, ledgerOf, modeOf, PLAN_TAB, settingsOf, thisMonday, type Ctx } from "./engine.js";
import { follow, hashOf } from "./follow.js";
import { readPictures } from "./posted.js";

/** The statistics tab goes by one of these names. */
const STATS_TABS = ["thong ke bai tap", "tro giang"];
/** This many readings in a row fail before the management is told (once a day). */
const FAILURES_TOLD = 6;

type Seen = { at: number; failures: number; statsDay?: string };
/** When each class's file was last read by this run of the bot: after a restart every file is read again. */
const seen = new WeakMap<FeatureDb, Map<string, Seen>>();

/**
 * Once a minute: the class files whose reading is due (every 10 minutes each, a few per minute so Google's limit is never near),
 * the new week on Sunday, the pictures teachers posted, and what has to be asked about the files.
 */
export async function tick(ctx: Ctx): Promise<void> {
  if (modeOf(ctx) === "off") return;
  const now = ctx.clock.now();
  const mine = seen.get(ctx.db) ?? new Map<string, Seen>();
  seen.set(ctx.db, mine);
  const classes = ctx.pack.classes.list({ status: "active" }).filter((c) => (c.sheetId ?? "") !== "");
  const all = classes.map((cls) => ({ cls, every: settingsOf(ctx, cls.id).readEveryMinutes, last: mine.get(cls.id)?.at ?? 0 }));
  const share = Math.ceil(all.reduce((sum, x) => sum + 1 / x.every, 0));
  const due = all.filter((x) => now.getTime() - x.last >= x.every * 60_000).sort((a, b) => a.last - b.last);
  for (const { cls } of due.slice(0, share)) await readOne(ctx, cls, mine);
  for (const cls of classes) {
    try {
      await readPictures(ctx, cls);
      ask(ctx, cls);
    } catch (err) {
      ctx.log.error({ classId: cls.id, err: msgOf(err) }, "weekly-plan step failed");
    }
  }
}

async function readOne(ctx: Ctx, cls: ClassRecord, mine: Map<string, Seen>): Promise<void> {
  const now = ctx.clock.now();
  const s = mine.get(cls.id) ?? { at: 0, failures: 0 };
  mine.set(cls.id, s);
  s.at = now.getTime();
  try {
    await readClass(ctx, cls, s);
    s.failures = 0;
  } catch (err) {
    s.failures++;
    ctx.log.warn({ classId: cls.id, err: msgOf(err), failures: s.failures }, "the class's file could not be read or followed");
    // The copy whose time passed meanwhile is recorded as skipped, so the morning message names it.
    const w = copyWindow(settingsOf(ctx, cls.id), now);
    if (now.getTime() >= w.until.getTime()) ledgerOf(ctx).claim(copyKey(cls.id, w.week), { dueAt: w.dueAt, until: w.until, now });
    if (s.failures !== FAILURES_TOLD || modeOf(ctx) === "shadow") return;
    ctx.pack.alert({
      level: "warn",
      key: `plan-file:${cls.id}:${vnDay(now)}`,
      titleVi: `Không đọc được file của lớp ${cls.id}`,
      detailVi: `Vinh không mở được bảng tính của lớp ${cls.id} đã ${s.failures} lần liền (${msgOf(err)}), nên đang theo kế hoạch đọc được lần trước. Kiểm tra bảng tính còn chia sẻ cho tài khoản của bot không; Vinh vẫn tự thử lại.`,
      titleEn: `The file of class ${cls.id} cannot be read`,
      detailEn: `Vinh could not open the spreadsheet of class ${cls.id} ${s.failures} times in a row (${msgOf(err)}), so the plan last read is still followed. Check that the sheet is still shared with the bot's account; Vinh keeps trying.`,
    });
  }
}

async function readClass(ctx: Ctx, cls: ClassRecord, s: Seen): Promise<void> {
  const now = ctx.clock.now();
  const today = vnDay(now);
  const own = ctx.pack.sheets.ownTab(cls.id);
  const withStats = s.statsDay !== today;
  const names = [PLAN_TAB, own, ...(withStats ? STATS_TABS : [])];
  let tabs = await ctx.pack.sheets.readTabs(cls.id, names);
  if (!tabs) return;
  // What was said in the chat and is not in the plan yet (Google was away, or the week was written after it) is put there first.
  if ((await correctPlan(ctx, cls.id, tabs)).days.length > 0) tabs = (await ctx.pack.sheets.readTabs(cls.id, names)) ?? tabs;
  const o = { cancelled: calledOff(ctx, cls.id) };
  const people = parsePlanTab(tabs.get(PLAN_TAB)?.rows ?? [], today, o);
  const copies = parsePlanTab(tabs.get(own)?.rows ?? [], today, o);
  // The teachers' tab counts; Vinh's own copy only for a week they have not written there.
  const weeks: PlanWeek[] = [...people.weeks, ...copies.weeks.filter((w) => !people.weeks.some((p) => p.monday === w.monday))].sort((a, b) => a.monday.localeCompare(b.monday));

  const stats = STATS_TABS.map((t) => tabs.get(t)).find((t) => t !== undefined);
  s.statsDay = today;
  const oldest = addDays(thisMonday(now), -7 * settingsOf(ctx, cls.id).checkWeeksBack);
  for (const p of [...people.problems, ...(stats ? statsHeaderProblems(stats.rows, people.weeks, today) : [])]) {
    if (p.monday >= oldest) ctx.pack.sheetProblems.note({ classId: cls.id, key: p.key, text: p.text });
  }

  for (const w of weeks) if (w.monday >= thisMonday(now)) await follow(ctx, cls, w, weeks);
  await copyNextWeek(ctx, cls, weeks, people.weeks.at(-1)?.col);
}

/** A question about a day or a week that is over (it came up in trial mode, or at night) is not worth asking any more. */
function isPast(key: string, today: string): boolean {
  const m = /^plan-(change|no-time|post|no-lesson):(\d{4}-\d{2}-\d{2})/u.exec(key);
  if (!m) return false;
  return (m[1] === "change" || m[1] === "no-time" ? (m[2] as string) : addDays(m[2] as string, 6)) < today;
}

/**
 * What looks wrong or unclear in the class's file, all in one message to its teachers, each thing once ever. Not between 22:30
 * and 07:00.
 */
function ask(ctx: Ctx, cls: ClassRecord): void {
  const now = ctx.clock.now();
  const today = vnDay(now);
  const open = ctx.pack.sheetProblems.unsaid(cls.id).filter((p) => !isPast(p.key, today));
  const first = open[0];
  if (!first) return;
  const set = settingsOf(ctx, cls.id);
  if (now.getTime() < atTime(today, set.askFrom).getTime() || now.getTime() >= atTime(today, set.askUntil).getTime()) return;
  const many = open.length > 1;
  const text = render(ctx, cls, "plan-questions", { one: many ? "" : first.text, many, list: open.map((p) => ({ text: p.text })) });
  const told = tellTeachers(ctx, { key: `${FEATURE_ID}:ask:${cls.id}:${hashOf(open.map((p) => p.key))}`, classId: cls.id, text });
  // In trial mode it was only drafted: it is still to be said once the feature really runs.
  if (told.ok && !told.send.dropped && modeOf(ctx, cls.id) !== "shadow") ctx.pack.sheetProblems.said(cls.id, open.map((p) => p.key));
}
