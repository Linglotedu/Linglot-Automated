import { isoWeekVn, vnParts } from "@linglot/core";
import { addDays, atTime, vnDay, weekdayOf } from "../../src/domain/calendar.js";
import { mondayOfIsoWeek } from "../../src/domain/weeks.js";
import { ddmmOf } from "../../src/stats.js";

/*
 * The weekly check itself (BS-9). Pure: the posts, the lessons and the time come in, the rows of the table go out. What nobody can
 * know is said as "?", with the reason: a class is never told off for something that may be there.
 */

export type What = "homework-plan" | "stats-reports";
export type PostKind = "plan" | "homework" | "report" | "recording" | "results";
/** A day of a posted plan with a lesson, its hour and its number as written, or a day off. `stage`: its words name a new stage ("ĐỢT 2"). */
export type PlannedDay = { date: string; start?: string; n?: number; off?: true; stage?: true };
/** `date`: the day the post names, of a lesson its day, of a week its first. `none`: it says that there is none of it that week. */
export type Post = { kind: PostKind; at: Date; date?: string; lesson?: number; days?: PlannedDay[]; none?: true };
/** `recorded`: its recording is known to be there, but not since when. */
export type Lesson = { date: string; startAt?: Date; endAt?: Date; n?: number; recorded?: true };

export type Checked = {
  label: string;
  /** The course of one learner: each skill counts its own lessons there. */
  oneToOne?: true;
  /** The lessons of the week and of the weeks around it, in order, as far as anybody said when they are. */
  lessons: Lesson[];
  /** In the order they were posted. */
  posts: Post[];
  /** Everything posted in the group since then is known. */
  readFrom: Date;
  /** When the posts were made that still wait to be looked at. */
  open: Date[];
  /** The same of posts nobody could read. */
  failed: Date[];
  /** The same of files from somebody he does not know. */
  strangers: Date[];
  /** Known to have no lesson that week: a break, or only its lessons were called off and the homework goes on. */
  off?: "break" | "lessons";
};

export type Question = { what: What; week: string; now: Date; limit: Date; report: { onTimeHours: number; fairHours: number }; classes: Checked[] };
export type Fill = "light" | "strong";
/** `none`: it is not there, whether or not its time is up. `missing`: something should be there and is not, or may still turn up among the posts that wait. */
export type Row = { label: string; cells: { text: string; fill?: Fill; none?: true }[]; notes: string[]; missing: boolean };

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** A lesson that ends early is reported before its time is over. */
const EARLY_MS = 30 * MIN;
/** A report or a recording that names no day belongs to a lesson of the last two days. */
const BELONGS_MS = 48 * HOUR;
/** So soon after a lesson's report another one is a part of it: the words first, then the picture. */
const PART_MS = HOUR;
/** Posts made longer after the first day a week's plan, homework or statistics could be posted on say nothing about that week. */
const WINDOW_DAYS = 10;
/** So many days off, and nothing else, are a break. */
const BREAK_DAYS = 3;
/** From this lesson on a new stage may begin with lesson 1. */
const STAGE_ENDS = 20;

const DAY_NAMES = ["", "T2", "T3", "T4", "T5", "T6", "T7", "CN"];
const dayName = (date: string): string => DAY_NAMES[weekdayOf(date)] ?? "";
const STRANGER = "có file từ tài khoản chưa nhận diện";

/** "13h46 CN", with the date once the day's name could be another week's. */
function moment(at: Date, due: Date): string {
  const { hh, mm } = vnParts(at);
  const day = vnDay(at);
  return `${hh}h${mm === 0 ? "" : String(mm).padStart(2, "0")} ${dayName(day)}${at.getTime() - due.getTime() < 6 * DAY ? "" : ` ${ddmmOf(day)}`}`;
}

/**
 * The week a plan, extra homework or a table of results is for. The dates it names decide: a week that is said to begin on the
 * Sunday before it is still that week, and nobody has a week's results before its Friday. Without dates a plan is for the coming
 * week from Friday on, and results are of the week that ended or is ending.
 */
export function weekOfPost(kind: "plan" | "homework" | "results", at: Date, date?: string): string {
  const usual = isoWeekVn(new Date(at.getTime() + (kind === "results" ? -5 : 3) * DAY));
  const monday = mondayOfIsoWeek(usual);
  if (date === undefined || (date >= addDays(monday, -1) && date <= addDays(monday, 6))) return usual;
  const named = isoWeekVn(atTime(date, "12:00"));
  return kind === "results" && at < atTime(addDays(mondayOfIsoWeek(named), 4), "00:00") ? usual : named;
}

/** The days of the week's plan: of several posts the last one that names its days. */
const planOf = (posts: readonly Post[], week: string): PlannedDay[] =>
  posts.findLast((p) => p.kind === "plan" && p.days !== undefined && p.days.length > 0 && weekOfPost("plan", p.at, p.date) === week)?.days ?? [];

/** The lessons a week's posted plan names. A day off has none, and neither has a day of work at home. */
export function lessonsOfPlan(posts: readonly Post[], week: string, durationMin: number): Lesson[] {
  return planOf(posts, week).flatMap((d) => {
    if (d.off === true) return [];
    const startAt = d.start === undefined ? undefined : atTime(d.date, d.start);
    return [{ date: d.date, ...(startAt ? { startAt, endAt: new Date(startAt.getTime() + durationMin * MIN) } : {}), ...(d.n === undefined ? {} : { n: d.n }) }];
  });
}

/** `waits`: the posts are only waiting to be looked at, so it is worth asking again later. */
type Cell = { text: string; fill?: Fill; none?: true; notes: string[]; waits?: true };

/** Why nothing found between two moments may be wrong; undefined when he knows everything posted then. */
function unsure(c: Checked, from: Date, to: Date): Pick<Cell, "waits"> & { why: string } | undefined {
  const within = (d: Date): boolean => d >= from && d <= to;
  if (c.open.some(within)) return { why: "có bài đăng đang chờ xem", waits: true };
  if (c.failed.some(within)) return { why: "có bài đăng chưa đọc được" };
  return c.readFrom > from ? { why: `chưa có lịch sử trước ${ddmmOf(vnDay(c.readFrom))}` } : undefined;
}

/** Nothing was found between two moments: missing, or not known. */
function nothing(c: Checked, from: Date, to: Date): Cell {
  const why = unsure(c, from, to);
  if (why) return { text: "?", notes: [why.why], ...(why.waits ? { waits: true } : {}) };
  return { text: "Chưa", fill: "strong", none: true, notes: c.strangers.some((d) => d >= from && d <= to) ? [STRANGER] : [] };
}

/** The week is a break: by all that is known of the class, or by a plan of nothing but days off. */
function isOff(c: Checked, week: string): boolean {
  const days = planOf(c.posts, week);
  return c.off === "break" || (days.length >= BREAK_DAYS && days.every((d) => d.off === true));
}

/** What is posted once for the whole week: the extra homework and the plan before it begins, the statistics after it. */
function onceAWeek(c: Checked, q: Question, kind: "plan" | "homework" | "results", name: string, onTime: string): Cell {
  const from = atTime(addDays(mondayOfIsoWeek(q.week), kind === "results" ? 5 : -3), "00:00");
  // Friday's table is the provisional one: what the week came to is posted after it.
  const ofWeek = c.posts.filter((p) => p.kind === kind && weekOfPost(kind, p.at, p.date) === q.week && (kind !== "results" || p.at >= from));
  const first = ofWeek.find((p) => p.none !== true);
  if (first && first.at <= q.limit) return { text: onTime, notes: [] };
  if (ofWeek.some((p) => p.none === true)) return { text: "Không có", notes: [`giáo viên báo tuần này không có ${name}`] };
  if (first) {
    // An earlier post he could not read may have been it.
    const why = unsure(c, from, q.limit)?.why;
    return { text: "Chậm", fill: "light", notes: [`${name} đưa ${moment(first.at, q.limit)}`, ...(why === undefined ? [] : [why])] };
  }
  if (isOff(c, q.week)) return { text: "Nghỉ", notes: [] };
  const cell = nothing(c, from, new Date(Math.min(q.now.getTime(), from.getTime() + WINDOW_DAYS * DAY)));
  // Before the limit nothing is missing yet.
  return cell.none && q.now < q.limit ? { text: cell.text, none: true, notes: [] } : cell;
}

/** Where the numbers of the plan's lessons break the count: each is the one before + 1, the first one follows the last lesson known before the plan's first day. */
function orderNote(c: Checked, week: string): string[] {
  if (c.oneToOne) return [];
  const days = planOf(c.posts, week);
  const start = [mondayOfIsoWeek(week), ...days.map((d) => d.date)].sort()[0] as string;
  const counted = (last: number | undefined, l: { n?: number }): number | undefined => l.n ?? (last === undefined ? undefined : last + 1);
  const planned = c.lessons.filter((l) => l.date < start).reduce<number | undefined>(counted, undefined);
  const reported = c.posts.findLast((p) => p.kind === "report" && p.lesson !== undefined && (p.date ?? vnDay(p.at)) < start)?.lesson;
  // With no plan of the week before, one lesson after the last report may not be reported yet.
  let before = [planned, reported, planned === undefined && reported !== undefined ? reported + 1 : undefined].filter((n) => n !== undefined);
  const wrong: string[] = [];
  for (const { n, off, stage } of days) {
    if (off === true) continue;
    if (n === undefined) {
      before = before.map((b) => b + 1);
      continue;
    }
    const follows = before.length === 0 || before.includes(n - 1) || (n === 1 && (stage === true || before.some((b) => b >= STAGE_ENDS)));
    if (!follows) wrong.push(`buổi ${before[0] as number} rồi ${n}`);
    before = [n];
  }
  return wrong.length === 0 ? [] : [`Chưa đúng thứ tự buổi (${wrong.join(", ")})`];
}

type Held = Lesson & { report?: Date; recordedAt?: Date; /** The report names a later day: the lesson was held then. */ movedMs: number; says: string[] };

/** Without its hour a lesson began and ended, as far as anybody knows, with its day. */
const began = (l: Lesson): number => (l.startAt ?? atTime(l.date, "00:00")).getTime();
const ended = (l: Lesson): number => (l.endAt ?? atTime(l.date, "00:00")).getTime();
/** When it is over for sure: without its hour, with its day. */
const over = (l: Lesson): number => ended(l) + (l.endAt ? 0 : DAY);

/** Every report and recording with its lesson: the one of the day it names, else of its number, else the last one before it. The first counts. */
function withPosts(c: Checked): Held[] {
  const held = c.lessons.map((l): Held => ({ ...l, movedMs: 0, says: [] }));
  const lastBefore = (at: number, of: (l: Lesson) => number): Held | undefined => held.findLast((l) => of(l) <= at && at - of(l) <= BELONGS_MS);
  for (const p of c.posts) {
    const at = p.at.getTime();
    const named = held.findLast((l) => l.date === p.date && began(l) <= at);
    if (p.kind === "recording") {
      const l = named ?? lastBefore(at, began);
      if (l) l.recordedAt ??= p.at;
    }
    if (p.kind !== "report") continue;
    const own = named ?? (p.lesson === undefined ? undefined : held.findLast((l) => l.n === p.lesson && ended(l) <= at + EARLY_MS && at - ended(l) <= BELONGS_MS));
    if (own?.report && at - own.report.getTime() <= PART_MS) continue;
    // A lesson that has its report already: the heading was copied from it, and the report is of the lesson that has just ended.
    const l = [own, lastBefore(at + EARLY_MS, ended)].find((x) => x !== undefined && x.report === undefined);
    if (!l) continue;
    l.report = p.at;
    if (p.date !== undefined && p.date !== l.date) {
      l.says.push(`báo cáo ghi ngày ${ddmmOf(p.date)}, kế hoạch là ngày ${ddmmOf(l.date)}`);
      // Held that day only if it can have ended by then: a heading often names the day the report is written, the morning after.
      const later = Date.parse(p.date) - Date.parse(l.date);
      if (later > 0 && over(l) + later <= at + EARLY_MS) l.movedMs = later;
    }
    if (p.lesson !== undefined && l.n !== undefined && p.lesson !== l.n) l.says.push(`báo cáo ghi buổi ${p.lesson}, kế hoạch là buổi ${l.n}`);
  }
  return held;
}

const GRADES = ["Kịp thời", "Tương đối kịp thời", "Chậm"] as const;
const worst = (fills: (Fill | undefined)[]): Fill | undefined => (fills.includes("strong") ? "strong" : fills.includes("light") ? "light" : undefined);

/** The reports of the week's lessons, each on its own. A lesson whose time for the report is still running is left out. */
function reports(c: Checked, q: Question): Cell {
  const monday = mondayOfIsoWeek(q.week);
  const sunday = addDays(monday, 6);
  const inWeek = (date: string): boolean => date >= monday && date <= sunday;
  const lessons = withPosts(c).filter((l) => inWeek(l.date));
  if (lessons.length === 0) {
    if (c.posts.some((p) => p.kind === "report" && inWeek(p.date ?? vnDay(p.at)))) return { text: "Đã đưa", notes: ["chưa rõ giờ học"] };
    return c.off !== undefined || isOff(c, q.week) ? { text: "Nghỉ", notes: [] } : { text: "?", notes: ["chưa thấy lịch tuần này"] };
  }
  const cells: (Cell & { day: string })[] = [];
  for (const l of lessons) {
    const day = lessons.length > 1 ? `${dayName(l.date)} ` : "";
    const end = over(l) + l.movedMs;
    const grade = (at: Date): 0 | 1 | 2 => (at.getTime() - end <= q.report.onTimeHours * HOUR ? 0 : at.getTime() - end <= q.report.fairHours * HOUR ? 1 : 2);
    const isDue = grade(q.now) > 0;
    const until = new Date(Math.min(q.now.getTime(), end + BELONGS_MS));
    if (l.report === undefined) {
      if (isDue) cells.push({ day, ...nothing(c, new Date(began(l)), until) });
      continue;
    }
    const g = grade(l.report);
    const notes = [...l.says];
    if (l.endAt === undefined) notes.push("chưa rõ giờ học");
    else if (g === 2) notes.push(`báo cáo ${day}đưa ${moment(l.report, new Date(end))}`);
    if (l.recordedAt !== undefined && l.endAt !== undefined && grade(l.recordedAt) > g) notes.push(`record ${day}đưa muộn (${moment(l.recordedAt, new Date(end))})`);
    if (l.recordedAt === undefined && l.recorded !== true && isDue && !unsure(c, new Date(began(l)), until)) notes.push(`${day}chưa có record`);
    cells.push({ day, notes, ...(l.endAt === undefined ? { text: "Đã đưa" } : { text: GRADES[g], ...(g === 2 ? { fill: "light" as const } : {}) }) });
  }
  if (cells.length === 0) return { text: "Chưa đến hạn", notes: [] };
  const fill = worst(cells.map((x) => x.fill));
  return {
    text: cells.map((x) => `${x.day}${x.text}`).join(", "), notes: cells.flatMap((x) => x.notes),
    ...(fill ? { fill } : {}), ...(cells.some((x) => x.none) ? { none: true } : {}), ...(cells.some((x) => x.waits) ? { waits: true } : {}),
  };
}

/** The rows of the week's table, one per class, in the order they are given. */
export function check(q: Question): Row[] {
  return q.classes.map((c) => {
    const cells = q.what === "homework-plan"
      ? [onceAWeek(c, q, "homework", "bài tập bổ trợ", "Rồi"), onceAWeek(c, q, "plan", "kế hoạch", "Rồi")]
      : [onceAWeek(c, q, "results", "thống kê", "Kịp thời"), reports(c, q)];
    return {
      label: c.label,
      cells: cells.map(({ text, fill, none }) => ({ text, ...(fill ? { fill } : {}), ...(none ? { none } : {}) })),
      notes: [...new Set([...cells.flatMap((x) => x.notes), ...(q.what === "homework-plan" ? orderNote(c, q.week) : [])])],
      missing: cells.some((x) => x.fill === "strong" || x.waits === true),
    };
  });
}
