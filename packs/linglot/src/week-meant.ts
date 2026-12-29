import { isoWeekVn, vnParts, type Requester } from "@linglot/core";
import type { Ctx } from "./common.js";
import { vnDay } from "./domain/calendar.js";
import type { AssignmentKind } from "./domain/events.js";
import { weekIn } from "./domain/when.js";

const TALK_MS = 2 * 3_600_000;
const WEEK_MS = 7 * 86_400_000;

/** The week (yyyy-Www) these words name, as people say it: "tuần rồi", "21-27/12". Undefined when they name none. */
export function weekNamed(ctx: Ctx, said: string | undefined): string | undefined {
  const monday = said === undefined ? undefined : weekIn(said, vnDay(ctx.clock.now()));
  return monday === undefined ? undefined : isoWeekVn(new Date(`${monday}T12:00:00+07:00`));
}

/** The week that was named last in this chat, by them or by him ("Thống kê bài tập tuần 21/12 - 27/12"), within two hours: what is said next is about it. */
export function weekSpokenOf(ctx: Ctx, r: Requester): string | undefined {
  if (r.kind !== "person") return undefined;
  const lines = ctx.db
    .prepare("SELECT text FROM messages WHERE thread_id = ? AND at >= ? AND text IS NOT NULL AND direction IN ('in', 'out') ORDER BY at DESC LIMIT 20")
    .all(r.threadId, new Date(ctx.clock.now().getTime() - TALK_MS).toISOString()) as { text: string }[];
  for (const { text } of lines) {
    const week = weekNamed(ctx, text);
    if (week !== undefined) return week;
  }
  return undefined;
}

/**
 * The week that marks or a word about handed-in work are for, when nobody named it: the one this chat is about, if it has such homework; else the
 * one of this week and last week that has. Where both have, it is last week's until this week's is due, one of these students has handed it in,
 * or Friday has come. What is said back names the week.
 */
export function weekMeant(ctx: Ctx, r: Requester, o: { classId: string; kind: AssignmentKind | undefined; students: ReadonlySet<string> }): string {
  const at = ctx.clock.now();
  const [now, last] = [isoWeekVn(at), isoWeekVn(new Date(at.getTime() - WEEK_MS))];
  const of = (w: string) => ctx.pack.weeks.assignments(o.classId, w).filter((a) => o.kind === undefined || a.kind === o.kind);
  const spoken = weekSpokenOf(ctx, r);
  // Work the plan of the week they speak of does not name (`submission.mark` enters it) is of that week too, unless this week's plan has it.
  if ((spoken === now || spoken === last) && (of(spoken).length > 0 || of(now).length === 0)) return spoken;
  const [mine, before] = [of(now), of(last)];
  if (mine.length === 0 || before.length === 0) return mine.length === 0 && before.length > 0 ? last : now;
  const markable = vnParts(at).weekday >= 5 || mine.some((a) => a.dueAt.getTime() <= at.getTime())
    || ctx.pack.submissions.forWeek(o.classId, now, { closed: true }).some((s) => o.students.has(s.studentId) && mine.some((a) => a.id === s.assignmentId));
  return markable ? now : last;
}
