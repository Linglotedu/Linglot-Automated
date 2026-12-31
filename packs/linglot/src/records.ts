import { classOpen, foldVi, isoWeekVn, vnParts, type FeatureCtx } from "@linglot/core";
import { givenName } from "./common.js";
import { addDays, vnDay, weekdayOf } from "./domain/calendar.js";
import type { AssignmentKind } from "./domain/events.js";
import type { Grading } from "./domain/gradings.js";
import type { Score } from "./domain/scores.js";
import { formatScore, scoreOf, type Graded } from "./domain/scoring.js";
import { isToldOnly, missingFor, nextIsoWeek, sawWork } from "./domain/submissions.js";
import type { SiteStanding } from "./domain/homework-site.js";
import { mondayOfIsoWeek, workName, type Assignment } from "./domain/weeks.js";
import type { LinglotServices } from "./services.js";

/*
 * Everything on file about a class or a student, as plain facts for the conversation: one record each, so that no question
 * depends on having picked the right one of many small look-ups. Who may read which record is decided by the actions that
 * return them.
 */

type Ctx = FeatureCtx<LinglotServices>;

const DAY = 86_400_000;
const PLAN_CHARS = 1_500;
const DAYS = ["", "thứ 2", "thứ 3", "thứ 4", "thứ 5", "thứ 6", "thứ 7", "chủ nhật"];
const KINDS: Record<AssignmentKind, string> = {
  workbook: "Workbook", k12: "K12 (TAK12)", shadowing: "Shadowing", summary: "Bài viết", notebook: "Vở ghi",
  workbook_fix: "vở chữa Workbook", writing_fix: "vở chữa bài viết", supplementary: "bài bổ trợ", test: "bài kiểm tra",
};

const IN_PLAN = "số ghi trong tab KẾ HOẠCH";

const two = (n: number): string => String(n).padStart(2, "0");
const day = (date: string): string => `${DAYS[weekdayOf(date)] ?? ""} ${date.slice(8, 10)}/${date.slice(5, 7)}`;
const clock = (d: Date): string => `${two(vnParts(d).hh)}:${two(vnParts(d).mm)}`;
const moment = (d: Date): string => `${clock(d)} ${day(vnDay(d))}`;
const span = (week: string): string => `${day(mondayOfIsoWeek(week))} đến ${day(addDays(mondayOfIsoWeek(week), 6))}`;
const cut = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, max)}…`);
const weekBefore = (week: string): string => {
  const monday = new Date(`${addDays(mondayOfIsoWeek(week), -7)}T12:00:00+07:00`);
  return isoWeekVn(monday);
};
/** Leaves out what is not known, so the record stays short. */
const known = (o: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0)));

/** The lessons from yesterday to two weeks on; the link of one of today's lessons when it is on file. */
function lessons(ctx: Ctx, classId: string): Record<string, unknown>[] {
  const now = ctx.clock.now();
  const today = vnDay(now);
  const link = ctx.db.prepare("SELECT url FROM f_late_students_links WHERE class_id = ? AND day = ? ORDER BY at DESC, rowid DESC LIMIT 1").get(classId, today) as { url: string } | undefined;
  const room = link?.url ?? ctx.pack.classes.get(classId)?.zoomLink;
  return ctx.pack.calendar
    .list(classId, new Date(now.getTime() - DAY), new Date(now.getTime() + 14 * DAY), { status: ["planned", "held", "cancelled"] })
    .slice(0, 6)
    .map((s) => known({
      when: `${day(s.date)} ${clock(s.startAt)}-${clock(s.endAt)}`,
      // Counted from the start of the course the class is in now: a class of June may be at lesson 1 of its second course.
      // With where the number is from: asked for it, he named a list there is not.
      lessonOfThisCourse: s.n === undefined ? undefined : `${s.n} (${ctx.pack.calendar.numberInPlan(s) ? IN_PLAN : "em đếm tiếp từ buổi trước"})`,
      course: s.cycle !== undefined && s.cycle > 1 ? s.cycle : undefined,
      state: s.status === "cancelled" ? `nghỉ${s.cancelReason !== undefined ? `: ${s.cancelReason}` : ""}` : s.endAt <= now ? "đã học" : s.startAt <= now ? "đang học" : s.date === today ? "hôm nay" : undefined,
      zoomLink: s.date === today ? room : undefined,
      zoomLinkPostedAt: s.zoomLinkAt && clock(s.zoomLinkAt),
      recording: s.recordingUrl,
    }));
}

/** Today, tomorrow and the next lesson, said outright: left to count from "usually on Tuesday", a small model now and then put the lesson on the wrong day. */
function nearDays(ctx: Ctx, classId: string): Record<string, unknown> {
  const now = ctx.clock.now();
  const today = vnDay(now);
  const usual = ctx.pack.calendar.usual(classId);
  // A break, or one day somebody called off before its lesson was in the calendar.
  const calledOff = new Set(ctx.pack.calendar.words(classId, today).filter((w) => w.lessons.length === 0).map((w) => w.date));
  const dated = ctx.pack.calendar
    .list(classId, new Date(now.getTime() - DAY), new Date(now.getTime() + 14 * DAY), { status: ["planned", "held", "cancelled"] })
    .filter((s) => s.date >= today);
  if (dated.length === 0 && usual.length === 0) return {};
  // Up to the last dated lesson the dates count, a cancelled one as none; after it the usual days.
  const lastDated = dated.at(-1)?.date ?? "";
  const startsOn = (date: string): string[] =>
    date <= lastDated ? dated.filter((s) => s.date === date && s.status !== "cancelled").map((s) => clock(s.startAt))
    : calledOff.has(date) || ctx.pack.classes.offOn(classId, date) ? [] : usual.filter((s) => s.weekday === weekdayOf(date)).map((s) => s.start);
  const say = (date: string): string => `${day(date)}: ${startsOn(date).length > 0 ? `học ${startsOn(date).join(", ")}` : "không có buổi học"}`;
  const next = Array.from({ length: 15 }, (_, i) => addDays(today, i))
    .flatMap((date) => startsOn(date).map((start) => ({ date, start })))
    .find((x) => new Date(`${x.date}T${x.start.padStart(5, "0")}:00+07:00`) > now);
  return {
    today: say(today),
    tomorrow: say(addDays(today, 1)),
    nextLesson: next && `${day(next.date)} ${next.start}${next.date <= lastDated ? "" : " (theo lịch thường)"}`,
  };
}

const scoreText = (s: Score): string => `${KINDS[s.kind]}: ${[s.level, s.correct !== undefined && s.assigned !== undefined ? `${s.correct}/${s.assigned}` : s.value].filter((x) => x !== undefined).join(" ")}${s.remark ? ` (${s.remark})` : ""}`;

/** What everyone of a class may know: its lessons, breaks, and the plan and homework of a week. A plan not posted yet is for staff only (`drafts`). */
export function classFactsForAll(ctx: Ctx, classId: string, o: { drafts?: boolean } = {}): Record<string, unknown> {
  const now = ctx.clock.now();
  const week = isoWeekVn(now);
  const today = vnDay(now);
  const c = ctx.pack.classes.view(classId);
  const next = lessons(ctx, classId);
  const usual = ctx.pack.calendar.usual(classId).map((s) => `${DAYS[s.weekday] ?? ""} ${s.start}`);
  return known({
    classId,
    ...nearDays(ctx, classId),
    lessons: next.length > 0 ? next : usual.length > 0 ? `chưa có ngày cụ thể cho hai tuần tới; thường học ${usual.join(", ")}` : "chưa có buổi nào trong máy: chưa biết hôm nào học",
    usualLessons: next.length > 0 ? usual : [],
    breaks: ctx.pack.classes.breaksOf(classId).filter((b) => b.to >= today).map((b) => `${day(b.from)} đến ${day(b.to)}: ${b.reason}`),
    lessonsInCourse: c.cycleLength,
    classBeganOn: c.startDate,
    weeks: [weekBefore(week), week, nextIsoWeek(week)].flatMap((w) => {
      const r = ctx.pack.weeks.get(classId, w);
      // For the staff what is given on the homework site stands in `whoHandedIn` too, as soon as it is given.
      const homework = ctx.pack.weeks.assignments(classId, w).filter((a) => o.drafts !== true || a.site === undefined).map((a) => `${KINDS[a.kind]}${a.title !== "" && a.title !== KINDS[a.kind] ? ` (${a.title})` : ""}: hạn ${moment(a.dueAt)}`);
      const posted = r?.planPostedAt !== undefined || r?.postedByPerson !== undefined;
      const plan = posted || o.drafts === true ? (r?.planText ?? "") : "";
      if (homework.length === 0 && plan === "") return [];
      // For the staff the work of these two weeks stands in `whoHandedIn`, with its deadlines.
      const told = o.drafts === true && w <= week;
      return [known({ which: w === week ? "tuần này" : w > week ? "tuần sau" : "tuần trước", dates: span(w), plan: cut(plan, PLAN_CHARS), planPostedInMainGroup: posted, homework: told ? [] : homework })];
    }),
  });
}

/** The weeks whose table went to the main group: a family is told only the marks it already showed. */
const shownWeeks = (ctx: Ctx, classId: string): Set<string> =>
  new Set((ctx.db.prepare("SELECT iso_week FROM f_family_qa_stats_posted WHERE class_id = ?").all(classId) as { iso_week: string }[]).map((r) => r.iso_week));

/** What he marked of one student, newest first; before it the piece he is marking again. */
const markedOf = (ctx: Ctx, classId: string, studentId: string): Grading[] => [ctx.pack.gradings.markedAgain({ classId, studentId }) ?? [], ctx.pack.gradings.ofStudent(classId, studentId)].flat();

/** One piece he marked: when it came, the mark, and where it is now. */
function markedLine(ctx: Ctx, g: Grading, forFamily: boolean): string {
  const at = `bài gửi ${moment(ctx.pack.submissions.get(g.submissionId)?.receivedAt ?? g.createdAt)}: `;
  const score = g.score === undefined ? "" : `, ${formatScore(g.score, "vi")} điểm`;
  if (g.state === "returned") return `${at}đã trả${score}${!forFamily && g.returnedAt !== undefined ? `, lúc ${moment(g.returnedAt)}` : ""}`;
  if (forFamily) return `${at}${g.score === undefined ? "thầy cô đang chấm" : "chấm rồi, đang chờ thầy cô xem"}`;
  if (g.state === "superseded") return `${at}em ĐANG đọc và chấm lại, chưa xong, xong em gửi vào nhóm giáo viên (lần trước${score.slice(1)})`;
  const where = g.sentAt === undefined ? "chưa gửi vào nhóm giáo viên" : `em đã gửi vào nhóm giáo viên lúc ${moment(g.sentAt)}`;
  const { n } = ctx.db.prepare("SELECT COUNT(*) AS n FROM p_linglot_gradings WHERE submission_id = ?").get(g.submissionId) as { n: number };
  if (g.score === undefined) return `${at}em CHƯA chấm được, ${g.state === "held" ? "thầy cô tự chấm" : `nhờ thầy cô chấm, ${where}`}`;
  return `${at}chấm rồi${score}, ${n > 1 ? `đã chấm lại lúc ${moment(g.createdAt)}` : "mới chấm một lần, chưa chấm lại hay kiểm tra lại"}, ${where}, ${g.state === "held" ? "thầy cô bảo giữ lại" : "chưa trả cho bạn ấy"}`;
}

/** What was right and wrong in a piece, for whoever asks why the mark is low: not knowing it, he makes it up. */
function answersIn(g: Grading): string[] {
  const { right, graded } = scoreOf(g.pages.flatMap((p) => p.items));
  const told = (as: string, fits: (i: Graded) => boolean): string[] => g.pages.flatMap((p) => p.items.filter(fits).map((i) => `${as}: ${p.page === undefined ? "" : `trang ${p.page} `}bài ${i.exercise} câu ${i.item} “${cut(i.answer, 60)}”${i.key === undefined ? "" : `, đúng là “${cut(i.key, 60)}”`}`));
  const wrong = told("sai", (i) => i.verdict === "wrong" && i.doubt !== true);
  const doubts = [...told("chưa chắc, tạm tính đúng", (i) => i.verdict === "right" && i.doubt === true), ...told("chưa chắc, tạm tính sai", (i) => i.verdict === "wrong" && i.doubt === true)];
  return [`đúng ${right}/${graded} câu`, ...doubts.slice(0, 10), ...wrong.slice(0, 15), ...(wrong.length > 15 ? [`và ${wrong.length - 15} câu sai nữa`] : [])];
}

/**
 * One student. `forFamily`: only what their own family may hear (marks that were given back or posted, never flags or the
 * teachers' notes about the child).
 */
export function studentRecord(ctx: Ctx, classId: string, studentId: string, o: { forFamily: boolean }): Record<string, unknown> {
  const now = ctx.clock.now();
  const week = isoWeekVn(now);
  const shown = shownWeeks(ctx, classId);
  const gradings = markedOf(ctx, classId, studentId);
  let lacking = false;
  const weeks = [nextIsoWeek(week), week, weekBefore(week), weekBefore(weekBefore(week)), weekBefore(weekBefore(weekBefore(week)))].flatMap((w) => {
    const subs = ctx.pack.submissions.forWeek(classId, w).filter((s) => s.studentId === studentId);
    const left = missingFor(ctx.pack, classId, w, now, { upcoming: true, studentId })[0];
    const homework = ctx.pack.weeks.assignments(classId, w).filter((a) => (w <= week || a.site !== undefined) && ctx.pack.weeks.isFor(a, studentId)).map((a) => {
      const site = a.site === undefined ? undefined : { ...ctx.pack.site.standing(a.site), here: ctx.pack.site.host() };
      const his = site?.students.find((s) => s.studentId === studentId);
      const seen = sawWork(ctx.pack, classId, w, studentId, a.kind);
      const mine = subs.filter((s) => s.assignmentId === a.id);
      const item = left?.items.find((i) => i.assignment.id === a.id);
      lacking ||= seen && item !== undefined && mine.length === 0;
      const due = moment(item?.dueAt ?? a.dueAt);
      const came = mine.find((s) => !isToldOnly(s));
      const state = his?.state === "handed" ? `đã nộp trên ${site?.here}${o.forFamily ? "" : `, ${siteScore(his)}, làm khoảng ${his.minutes} phút`}`
        : his?.state === "doing" && item !== undefined ? `đang làm trên ${site?.here}, ${his.done}/${site?.questions} câu, chưa nộp, hạn ${due}`
        : came !== undefined
        ? `đã nộp lúc ${moment(came.receivedAt)}${mine.every((s) => s.late) ? " (muộn)" : ""}`
        : mine.length > 0 ? "đã nộp, theo lời thầy cô"
        : left?.claimed.some((i) => i.assignment.id === a.id) ? "gia đình báo đã làm, chưa kiểm tra"
          : item === undefined ? "đã có kết quả" : `${seen ? "chưa thấy nộp" : NOT_SEEN}, hạn ${due}${item.extended ? " (đã được gia hạn)" : ""}${item.dueAt > now ? ", còn trong hạn" : ""}${site === undefined ? "" : ` (làm trên ${site.here}, chưa mở)`}`;
      return `${workName(a, KINDS[a.kind])}: ${state}`;
    });
    const marks = !o.forFamily || shown.has(w) ? ctx.pack.scores.forWeek(classId, w).filter((s) => s.studentId === studentId).map(scoreText) : [];
    const pages = gradings.filter((g) => g.isoWeek === w).map((g) => markedLine(ctx, g, o.forFamily));
    const unplaced = subs.filter((s) => s.assignmentId === undefined).map((s) => moment(s.receivedAt));
    if (homework.length + marks.length + pages.length + unplaced.length === 0) return [];
    return [known({ which: w === week ? "tuần này" : w > week ? "tuần sau" : undefined, dates: span(w), homework, marks, markedWork: pages, receivedButNotSortedYet: unplaced })];
  });
  const [newest] = gradings;
  const from = new Date(now.getTime() - 28 * DAY);
  const paused = ctx.pack.families.pausedUntil(studentId);
  const groups = ctx.directory.groupsOfSubject(studentId).filter((g) => g.kind === "private" || g.kind === "one_to_one");
  return known({
    student: ctx.pack.students.get(studentId)?.name,
    classId,
    weeks: weeks.length > 0 ? weeks : "chưa có bài nào được giao hay nộp trong máy",
    answersInNewestMarkedWork: o.forFamily || newest === undefined || newest.state === "superseded" ? undefined : answersIn(newest),
    testsOnHomeworkSite: o.forFamily ? undefined : ctx.pack.site.tests(classId).flatMap((x) => x.students.filter((s) => s.studentId === studentId).map((s) => `${x.title} (${day(vnDay(x.closes))}): ${s.score === undefined ? (x.closes > now ? "chưa nộp" : "không nộp") : `${formatScore(s.score, "vi")} điểm`}`)),
    absences: ctx.pack.attendance.absences(studentId, 8).map((a) => `${day(a.date)}${a.excused ? " (có báo)" : ""}`),
    familyTold: ctx.pack.notices.since(from, { studentId }).filter((n) => n.kind !== "lead").map((n) => `${moment(n.at)}: ${n.kind}${n.text !== undefined && n.text !== "" ? `, "${cut(n.text, 160)}"` : ""}`),
    noRemindersUntil: paused && moment(paused),
    // The tool for the next step is named here, so that it is at hand when a colleague wants the family told.
    ...(o.forFamily ? {} : { ...(lacking ? { toTellTheFamily: "muốn báo nhóm riêng bài còn thiếu thì gọi luôn homework.remindClass (students: tên bạn này), công cụ tự hỏi lại trước khi gửi" } : {}), zaloGroup: groups.length > 0 ? groups.map((g) => g.name) : "em chưa ở nhóm riêng nào của bạn này", watching: ctx.pack.flags.open({ studentId, shadow: false }).map((f) => f.evidence.map((e) => e.vi).join("; ")) }),
  });
}

/** Said of work he has not received in a week he did not see from its start. */
const NOT_SEEN = "em chưa nhận được, mà đầu tuần đó em chưa vào nhóm nên có thể đã nộp rồi";

/** What a member of staff is called: the management's word, else their Zalo name. */
export function shownName(ctx: Ctx, id: string): string {
  const said = ctx.db.prepare("SELECT name FROM p_linglot_staff_names WHERE person_id = ?").get(id) as { name: string } | undefined;
  const zalo = said ?? (ctx.db.prepare("SELECT sender_name AS name FROM messages WHERE sender_id = ? AND sender_name <> '' ORDER BY at DESC LIMIT 1").get(id) as { name: string } | undefined);
  return zalo?.name ?? "có rồi, chưa rõ tên";
}

/** Whether this week's statistics stand in his tab of the class's file, so he never has to guess. */
function statsInFile(ctx: Ctx, classId: string, week: string): string | undefined {
  const mode = ctx.pack.sheets.mode("weekly-stats", classId);
  if (mode === "off" || (ctx.pack.classes.get(classId)?.sheetId ?? "") === "") return undefined;
  if (mode === "shadow") return "chưa ghi, vì em chưa bắt đầu nhận bài của lớp này";
  const at = ctx.pack.sheets.writtenAt(classId, [`stats:${week}`, `stats-week:${mondayOfIsoWeek(week)}`]);
  return at === undefined ? "chưa ghi lần nào (ghi bằng stats.file)" : `đã ghi vào tab "${ctx.pack.sheets.ownTab(classId)}", lần cuối ${moment(at)}`;
}

const WROTE_LINES = 8;
const todayStart = (ctx: Ctx): string => new Date(`${vnDay(ctx.clock.now())}T00:00:00+07:00`).toISOString();

/**
 * What he wrote in the class's main and private groups today and whether it got there; the homework reminders are counted apart. Asked
 * "em vừa nhắn gì cho các nhóm" with nothing of it before him, he said he had written nothing (26/12).
 */
function wroteToday(ctx: Ctx, classId: string): string[] {
  const groups = new Map(ctx.directory.groupsOfClass(classId).filter((g) => g.kind !== "teachers").map((g) => [g.zaloId, g.name]));
  const rows = ctx.db
    .prepare(`SELECT thread_id AS id, message_json AS message, state, reason, COALESCE(sent_at, created_at) AS at FROM outbox
              WHERE purpose = 'message' AND feature <> 'nudges' AND state IN ('queued', 'sending', 'sent', 'sent_unrecorded', 'failed') AND created_at >= ? ORDER BY seq`)
    .all(todayStart(ctx)) as { id: string; message: string; state: string; reason: string | null; at: string }[];
  // The same words to several families are one line.
  const lines = new Map<string, { at: Date; to: string[] }>();
  for (const r of rows) {
    const name = groups.get(r.id);
    if (name === undefined) continue;
    const m = JSON.parse(r.message) as { text?: string; images?: unknown[]; files?: unknown[] };
    const pages = (m.images?.length ?? 0) + (m.files?.length ?? 0);
    const came = r.state.startsWith("sent") ? "" : r.state !== "failed" ? " (đang chờ gửi)" : r.reason === "uncertain delivery" ? " (không chắc đã tới)" : " (không gửi được)";
    const what = `«${cut((m.text ?? "").replace(/\s+/gu, " "), 90)}»${pages > 0 ? ` kèm ${pages} ảnh` : ""}${came}`;
    const line = lines.get(what) ?? { at: new Date(r.at), to: [] };
    line.to.push(`“${name}”`);
    lines.set(what, line);
  }
  return [...lines].slice(-WROTE_LINES).map(([what, l]) => `${clock(l.at)} ${l.to.length > 3 ? `${l.to.length} nhóm` : l.to.join(", ")}: ${what}`);
}

/** Today's homework reminders, as they were really sent: asked "em nhắc lớp chưa" he guessed (25/12). */
function remindedToday(ctx: Ctx, classId: string): string {
  const private_ = new Set(ctx.directory.groupsOfClass(classId).filter((g) => g.kind === "private" || g.kind === "one_to_one").map((g) => g.zaloId));
  const sent = (ctx.db
    .prepare("SELECT thread_id AS id, MAX(sent_at) AS at FROM outbox WHERE feature = 'nudges' AND purpose = 'message' AND state IN ('sent', 'sent_unrecorded') AND sent_at >= ? GROUP BY thread_id")
    .all(todayStart(ctx)) as { id: string; at: string }[]).filter((r) => private_.has(r.id));
  const last = sent.map((r) => r.at).sort().at(-1);
  return last === undefined ? "hôm nay chưa nhắc bạn nào" : `hôm nay đã nhắc ${sent.length} bạn, lần cuối ${clock(new Date(last))}`;
}

/** What came in today and yesterday, by student with the times: asked "hôm nay có ai nộp chưa", he made it up from who is missing what (26/12). */
function cameIn(ctx: Ctx, classId: string): Record<string, unknown> {
  const today = vnDay(ctx.clock.now());
  const week = isoWeekVn(ctx.clock.now());
  const roster = ctx.pack.students.list(classId);
  const came = [weekBefore(week), week].flatMap((w) => {
    const work = ctx.pack.weeks.assignments(classId, w);
    return ctx.pack.submissions.forWeek(classId, w, { closed: true }).filter((s) => !isToldOnly(s)).map((s) => {
      const a = work.find((x) => x.id === s.assignmentId);
      return { studentId: s.studentId, date: vnDay(s.receivedAt), what: `${clock(s.receivedAt)} ${a ? workName(a, KINDS[a.kind]) : "chưa rõ bài nào"}` };
    });
  });
  const on = (date: string): string[] | string => {
    const lines = roster.flatMap((s) => {
      const mine = came.filter((x) => x.studentId === s.id && x.date === date);
      return mine.length === 0 ? [] : [`${s.name}: ${mine.map((x) => x.what).join(", ")}`];
    });
    return lines.length > 0 ? lines : "chưa nhận được bài nào";
  };
  return known({ today: on(today), yesterday: on(addDays(today, -1)), photosNotReadYet: roster.filter((s) => ctx.pack.submissions.unseen(s.id)).map((s) => s.name) });
}

/** Where he was not started he reads and drafts, and nothing goes out: said, or he promises what nobody will get. */
export const notStarted = (ctx: Ctx, classId: string): string | undefined =>
  classOpen(ctx.pack.settings, classId) ? undefined : `em CHƯA bắt đầu ở lớp này: em chỉ đọc và soạn nháp, chưa gửi gì vào nhóm nào của lớp. Ban quản lý nói “Vinh bắt đầu với lớp ${classId}” thì em bắt đầu`;

/** Where a week's table stands, in words. */
const STATS_STATE = {
  posted: "em đã đăng lên nhóm chính", "by-person": "thầy cô đã đăng lên nhóm chính", waiting: "em đã cho thầy cô xem, chưa đăng", draft: "mới là bản nháp", skipped: "không đăng", none: undefined,
} as const;

/** A Workbook on the homework site, for the staff: who handed in and with what score, who is at it and how far, who has not begun. `open`: those of whom it is still missing. */
function onSite(ctx: Ctx, a: Assignment, open: ReadonlySet<string>): Record<string, unknown> {
  const { questions, students } = ctx.pack.site.standing(a.site ?? "");
  const nameOf = (id: string): string => ctx.pack.students.get(id)?.name ?? "";
  const of = (state: SiteStanding["state"]): SiteStanding[] => students.filter((s) => s.state === state && (state === "handed" || open.has(s.studentId)));
  const at = ctx.pack.site.answeredAt();
  return {
    title: a.title,
    where: `làm trên ${ctx.pack.site.host()}${ctx.pack.site.fresh() || at === undefined ? "" : `, trang không trả lời từ ${moment(at)} nên có thể đã khác`}`,
    handedIn: of("handed").map((s) => `${nameOf(s.studentId)}: ${siteScore(s)}`),
    begunNotHandedIn: of("doing").map((s) => `${nameOf(s.studentId)}: làm ${s.done}/${questions} câu`),
    notBegun: of("new").map((s) => nameOf(s.studentId)),
    handedInOtherwise: students.filter((s) => s.state !== "handed" && !open.has(s.studentId)).map((s) => nameOf(s.studentId)),
  };
}
const siteScore = (s: SiteStanding): string => `${formatScore(s.first ?? 0, "vi")} điểm lần đầu${s.last !== undefined && s.last !== s.first ? `, sau khi sửa ${formatScore(s.last, "vi")}` : ""}${s.late ? ", nộp muộn" : ""}`;

/** So many tests on the homework site stand in the record of a class. */
const TESTS = 3;
/** The tests there whose results are open, for the staff: the family hears of a test from the teacher. */
function siteTests(ctx: Ctx, classId: string, nameOf: (id: string) => string): Record<string, unknown>[] {
  return ctx.pack.site.tests(classId).slice(0, TESTS).map(({ title, closes, students }) => {
    const took = students.flatMap((s) => (s.score === undefined ? [] : [{ who: nameOf(s.studentId), score: s.score }]));
    return known({
      test: `${title}, ${closes > ctx.clock.now() ? "đóng" : "đã đóng"} ${moment(closes)}`,
      average: took.length > 1 ? formatScore(took.reduce((n, s) => n + s.score, 0) / took.length, "vi") : undefined,
      scores: took.map((s) => `${s.who}: ${formatScore(s.score, "vi")}`),
      notHandedIn: students.filter((s) => s.score === undefined).map((s) => nameOf(s.studentId)),
    });
  });
}

/** The homework of a class on the site that is due next, or was due last, in one line for the list of classes. */
export function siteLine(ctx: Ctx, classId: string): string | undefined {
  const now = ctx.clock.now();
  const week = isoWeekVn(now);
  const all = [weekBefore(week), week, nextIsoWeek(week)].flatMap((w) => ctx.pack.weeks.assignments(classId, w)).filter((a) => a.site !== undefined).sort((x, y) => x.dueAt.getTime() - y.dueAt.getTime());
  const a = all.find((x) => x.dueAt > now) ?? all.at(-1);
  if (a === undefined) return undefined;
  const { students } = ctx.pack.site.standing(a.site ?? "");
  const n = (state: SiteStanding["state"]): number => students.filter((s) => s.state === state).length;
  return `${a.title}: ${n("handed")}/${students.length} đã nộp, ${n("doing")} đang làm, ${n("new")} chưa mở, hạn ${moment(a.dueAt)}`;
}

/** Everything about a class, for its staff and the management. */
export function classRecord(ctx: Ctx, classId: string): Record<string, unknown> {
  const now = ctx.clock.now();
  const week = isoWeekVn(now);
  const c = ctx.pack.classes.view(classId);
  const name = (id: string | undefined): string | undefined => (id === undefined || id === "bot" ? undefined : shownName(ctx, id));
  const groups = ctx.directory.groupsOfClass(classId);
  const of = (kind: string): string[] => groups.filter((g) => g.kind === kind).map((g) => `${g.name}${g.confirmed ? "" : " (chưa chắc)"}`);
  const roster = ctx.pack.students.list(classId);
  const waiting = ctx.pack.familiesWaiting().find((f) => f.classId === classId);
  // What is given on the homework site is there days ahead, and people ask how it goes.
  const homework = [nextIsoWeek(week), week, weekBefore(week)].flatMap((w) => {
    const list = ctx.pack.weeks.assignments(classId, w).filter((a) => w <= week || a.site !== undefined);
    if (list.length === 0) return [];
    const missing = missingFor(ctx.pack, classId, w, now, { upcoming: true });
    const lacks = (a: (typeof list)[number], seen: boolean): string[] =>
      missing.filter((m) => sawWork(ctx.pack, classId, w, m.studentId, a.kind) === seen && m.items.some((i) => i.assignment.id === a.id)).map((m) => m.name);
    const partly = list.some((a) => lacks(a, false).length > 0);
    const subs = ctx.pack.submissions.forWeek(classId, w);
    const nameOf = (id: string): string => roster.find((s) => s.id === id)?.name ?? "";
    return [{
      which: w === week ? "tuần này" : w > week ? "tuần sau" : "tuần trước",
      ...(partly ? { receivedNothingYet: NOT_SEEN } : {}),
      work: list.map((a) => known({
        kind: workName(a, KINDS[a.kind]),
        due: moment(a.dueAt),
        ...(a.site !== undefined ? onSite(ctx, a, new Set(missing.filter((m) => m.items.some((i) => i.assignment.id === a.id)).map((m) => m.studentId))) : { notHandedIn: lacks(a, true), receivedNothingYet: lacks(a, false) }),
        saidDoneNotChecked: missing.filter((m) => m.claimed.some((i) => i.assignment.id === a.id)).map((m) => m.name),
        late: [...new Set(subs.filter((s) => s.assignmentId === a.id && s.late).map((s) => nameOf(s.studentId)))],
      })),
      ...known({ photosNotSortedYet: subs.filter((s) => s.assignmentId === undefined).map((s) => nameOf(s.studentId)) }),
    }];
  });
  return {
    ...classFactsForAll(ctx, classId, { drafts: true }),
    ...known({
      notStarted: notStarted(ctx, classId),
      mainTeacher: name(c.gvId) ?? "chưa biết",
      assistant: name(c.ta),
      googleSheet: (c.sheetId ?? "") === "" ? "chưa có link file của lớp" : `https://docs.google.com/spreadsheets/d/${c.sheetId}`,
      zoomRoom: c.zoomLink,
      mainGroup: of("main"),
      teacherGroup: of("teachers"),
      // A group's name is told where it does not say whose it is.
      students: roster.map((s) => {
        const own = ctx.directory.groupsOfSubject(s.id).filter((x) => x.kind === "private" || x.kind === "one_to_one").map((x) => x.name);
        const odd = own.filter((g) => !foldVi(g).includes(foldVi(givenName(s.name))));
        return own.length === 0 ? `${s.name} (em chưa ở nhóm riêng)` : odd.length > 0 ? `${s.name} (nhóm riêng "${odd.join('", "')}")` : s.name;
      }),
      cameIn: cameIn(ctx, classId),
      whoHandedIn: homework,
      testsOnHomeworkSite: siteTests(ctx, classId, (id) => roster.find((s) => s.id === id)?.name ?? ""),
      // What he did himself: without it he guesses whether a piece was sent, and to whom, and his answers are checked against it.
      iDid: known({
        workIMarkedThisWeek: roster.flatMap((s) => markedOf(ctx, classId, s.id).filter((g) => now.getTime() - g.createdAt.getTime() < 7 * DAY).map((g) => `${s.name}, ${markedLine(ctx, g, false)}`)),
        homeworkReminders: remindedToday(ctx, classId),
        wroteToFamiliesToday: wroteToday(ctx, classId),
        statsOfLastWeek: STATS_STATE[ctx.pack.statsState(classId, weekBefore(week)) ?? "none"],
        statsOfThisWeekInFile: statsInFile(ctx, classId, week),
      }),
      familyMessagesWaiting: waiting && waiting.waiting + waiting.openCases > 0 ? waiting.waiting + waiting.openCases : undefined,
    }),
  };
}
