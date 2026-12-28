import { isoWeekVn, vnParts, type Bi } from "@linglot/core";
import { addDays, atTime, vnDay } from "../../src/domain/calendar.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import { renderTable, type TableModel } from "../../src/media/table-image.js";
import { dayName } from "../../src/sheets/plan-tab.js";
import { ddmmOf, keepDrawn, keepWord, spanOf } from "../../src/stats.js";
import { check, lessonsOfPlan, type Checked, type Lesson, type PlannedDay, type Post, type PostKind, type Row, type What } from "./check.js";
import { settingsOf, watched, type Ctx, type Watched } from "./engine.js";
import { cutOff, stillLooking } from "./take.js";
import type { PostCheckSettings } from "./settings.js";

/** In the names of the columns, words with a no-break space between them stay on one line of the head. */
const WORDS: Record<What, { title: string; about: string; columns: [string, string]; short: [string, string] }> = {
  "homework-plan": { title: "Kiểm tra bài tập bổ trợ và kế hoạch tuần", about: "bài tập bổ trợ và kế hoạch", columns: ["Bài\u00a0tập bổ\u00a0trợ", "Kế\u00a0hoạch"], short: ["bài tập bổ trợ", "kế hoạch"] },
  "stats-reports": { title: "Kiểm tra thống kê bài tập và báo cáo buổi học", about: "thống kê bài tập và báo cáo buổi học", columns: ["Thống\u00a0kê bài\u00a0tập", "Báo\u00a0cáo buổi\u00a0học lên\u00a0nhóm\u00a0chính"], short: ["thống kê", "báo cáo"] },
};

const hours = (d: Date): string => `${vnParts(d).hh}h${vnParts(d).mm === 0 ? "" : String(vnParts(d).mm).padStart(2, "0")}`;
type Shown = Row["cells"][number];

/** The moment the things of a week had to be there: the extra homework and the plan before the week begins, the statistics after it ended. */
export function limitOf(set: PostCheckSettings, what: What, week: string): Date {
  const monday = mondayOfIsoWeek(week);
  return what === "homework-plan" ? atTime(addDays(monday, -((8 - set.homework.weekday) % 7)), set.homework.by) : atTime(addDays(monday, 6 + set.results.weekday), set.results.by);
}

type PostRow = { kind: PostKind | "stranger"; at: string; date: string | null; lesson: number | null; days_json: string | null; none: number };

/** All that is known of a class around the week: its groups' posts, and of a class on record what the other features noted. The first source counts. */
function factsOf(ctx: Ctx, w: Watched, week: string, now: Date): Checked {
  const monday = mondayOfIsoWeek(week);
  const near = [-7, 0, 7].map((d) => isoWeekVn(atTime(addDays(monday, d), "12:00")));
  const [from, to] = [atTime(addDays(monday, -21), "00:00"), atTime(addDays(monday, 28), "00:00")];
  const groups = `group_id IN (${w.groupIds.map(() => "?").join(", ")})`;
  const rows = ctx.db.prepare(`SELECT kind, at, date, lesson, days_json, "none" FROM f_post_check_posts WHERE ${groups} AND at >= ? AND at < ?`).all(...w.groupIds, from.toISOString(), to.toISOString()) as PostRow[];
  const posts = rows.flatMap((r): Post[] => (r.kind === "stranger" ? [] : [{
    kind: r.kind, at: new Date(r.at),
    ...(r.date === null ? {} : { date: r.date }), ...(r.lesson === null ? {} : { lesson: r.lesson }), ...(r.days_json === null ? {} : { days: JSON.parse(r.days_json) as PlannedDay[] }), ...(r.none === 1 ? { none: true as const } : {}),
  }]));
  const unread = (state: "waiting" | "failed"): Date[] => (ctx.db.prepare(`SELECT at FROM f_post_check_waiting WHERE ${groups} AND state = ?`).all(...w.groupIds, state) as { at: string }[]).map((r) => new Date(r.at));
  const read = ctx.db.prepare(`SELECT MAX(read_from) AS since, COUNT(*) AS n FROM f_post_check_groups WHERE ${groups}`).get(...w.groupIds) as { since: string | null; n: number };

  const { classId } = w;
  const sessions = classId === undefined ? [] : ctx.pack.calendar.list(classId, atTime(addDays(monday, -7), "00:00"), atTime(addDays(monday, 14), "00:00"));
  for (const s of sessions) if (s.reportAt) posts.push({ kind: "report", at: s.reportAt, date: s.date });
  if (classId !== undefined) {
    for (const wk of near) {
      const plan = ctx.pack.weeks.get(classId, wk);
      for (const at of [plan?.postedByPerson?.at, plan?.planPostedAt]) if (at) posts.push({ kind: "plan", at: new Date(at), date: mondayOfIsoWeek(wk) });
    }
  }
  posts.sort((a, b) => a.at.getTime() - b.at.getTime());

  // The class's own calendar goes before the plan that was posted, also when it has no lesson left in a week. Of the days that had
  // passed when he came to know the class it has none: there the plan in the class's file says.
  const { defaultDurationMin } = ctx.pack.settings.effective<{ defaultDurationMin: number }>("classes-timetable");
  const offOn = (date: string): boolean => classId !== undefined && ctx.pack.classes.offOn(classId, date);
  const inWeek = (date: string, wk: string): boolean => date >= mondayOfIsoWeek(wk) && date <= addDays(mondayOfIsoWeek(wk), 6);
  const days = [...sessions.map((s) => s.date), ...(classId === undefined ? [] : ctx.pack.calendar.plannedDays(classId, addDays(monday, -7)))];
  const inFile = classId === undefined ? [] : ctx.pack.calendar.written(classId, addDays(monday, -7), addDays(monday, 13)).filter((l) => !sessions.some((s) => s.date === l.date));
  const planned = (wk: string): Lesson[] | undefined => (days.some((d) => inWeek(d, wk))
    ? [
        ...sessions.filter((s) => s.status === "planned" || s.status === "held")
          .map((s): Lesson => ({ date: s.date, startAt: s.startAt, endAt: s.endAt, ...(s.n === undefined ? {} : { n: s.n }), ...(s.recordingUrl === undefined ? {} : { recorded: true }) })),
        ...inFile,
      ].filter((l) => inWeek(l.date, wk)).sort((a, b) => a.date.localeCompare(b.date))
    : undefined);
  // A plan that begins with the Sunday before names that day's lesson once more: what the later plan says of it counts.
  const lessons = near.flatMap((wk) => planned(wk) ?? lessonsOfPlan(posts, wk, defaultDurationMin))
    .filter((l, i, all) => !offOn(l.date) && !all.slice(i + 1).some((x) => x.date === l.date && x.startAt?.getTime() === l.startAt?.getTime()))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.startAt?.getTime() ?? 0) - (b.startAt?.getTime() ?? 0));
  const offDays = [0, 1, 2, 3, 4, 5, 6].filter((d) => offOn(addDays(monday, d))).length;
  return {
    label: w.label, ...(w.oneToOne ? { oneToOne: true as const } : {}), lessons, posts, open: unread("waiting"), failed: unread("failed"),
    readFrom: read.since === null || read.n < w.groupIds.length ? now : new Date(read.since),
    strangers: rows.filter((r) => r.kind === "stranger").map((r) => new Date(r.at)),
    ...(offDays === 7 || planned(week)?.length === 0 ? { off: offDays > 0 ? "break" as const : "lessons" as const } : {}),
  };
}

/** The table of a week as it stands now: its picture and the Word file (`word`: the file alone), and the words above it. `missing`: a class has something missing. Undefined while he is in no class's group. */
export async function tableOf(ctx: Ctx, o: { what: What; week: string; again?: boolean; asked?: boolean; word?: boolean }): Promise<{ rows: Row[]; sent: { images?: string[]; files: string[] }; text: Bi; missing: boolean } | undefined> {
  const now = ctx.clock.now();
  const set = settingsOf(ctx);
  const classes = watched(ctx).map((w) => factsOf(ctx, w, o.week, now));
  if (classes.length === 0) return undefined;
  const limit = limitOf(set, o.what, o.week);
  const rows = check({ what: o.what, week: o.week, now, limit, report: set.report, classes });
  const words = WORDS[o.what];
  const { from, to } = spanOf(o.week);
  const model: TableModel = {
    title: words.title, subtitle: `Tuần ${from} - ${to}, kiểm tra lúc ${hours(now)} ngày ${ddmmOf(vnDay(now))}`,
    head: ["TT", "Lớp", ...words.columns, "Ghi chú"], columns: ["narrow", undefined, undefined, undefined, "wide"],
    rows: rows.map((r, i) => [String(i + 1), r.label, ...r.cells, { text: r.notes.join("; "), ink: "red" }]),
  };
  const sent = {
    ...(o.word === true ? {} : { images: [await keepDrawn(ctx, `post-check-${o.what}-${o.week}-${vnDay(now)}-${hours(now)}`, await renderTable(model))] }),
    files: [await keepWord(ctx, o.what === "homework-plan" ? "Kiem-tra-bai-bo-tro-va-ke-hoach" : "Kiem-tra-thong-ke-va-bao-cao", o.week, [model])],
  };
  const named = (is: (c: Shown) => boolean): string => rows.flatMap((r) => {
    const which = r.cells.flatMap((c, i) => (is(c) ? [words.short[i] as string] : []));
    return which.length === 0 ? [] : [`${r.label} (${which.length === r.cells.length ? "cả hai" : which.join(", ")})`];
  }).join(", ");
  const [missing, late, notYet] = [named((c) => c.fill === "strong"), named((c) => c.fill === "light"), named((c) => c.none === true && c.fill === undefined)];
  const unsure = rows.some((r) => r.cells.some((c) => c.text.includes("?")));
  const complete = missing === "" && late === "" && notYet === "" && !unsure;
  const noted = rows.some((r) => r.notes.length > 0);
  return {
    rows,
    sent,
    text: ctx.templates.both("table", {
      about: words.about, from, to, at: hours(now), first: o.again !== true, again: o.again === true,
      complete: complete && !noted, noted: complete && noted, missing, late, notYet, limit: `${hours(limit)} ${dayName(vnDay(limit)).vi}`, unsure,
      looking: o.asked === true && (cutOff(ctx) || stillLooking(ctx, now)),
    }),
    missing: rows.some((r) => r.missing),
  };
}
