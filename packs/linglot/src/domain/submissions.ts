import { randomUUID } from "node:crypto";
import { isoWeekVn, vnDate, type Clock, type Db } from "@linglot/core";
import { addDays } from "./calendar.js";
import type { LinglotEmit } from "./events.js";
import { parseHm } from "./text.js";
import { mondayOfIsoWeek } from "./weeks.js";

export type ClassifiedBy = "rule" | "ai" | "person";

/** Homework received from a student (feature architecture §2.1). */
export type Submission = {
  id: string;
  studentId: string;
  classId: string;
  /** The week the work counts in: `forWeek`, or a later week when it came after `forWeek` closed. */
  isoWeek: string;
  /** The week the work was for. */
  forWeek: string;
  assignmentId?: string;
  mediaIds: string[];
  receivedAt: Date;
  sourceMsgId: string;
  classifiedBy: ClassifiedBy;
  confidence: number;
  /** Received after the deadline (the week's Saturday deadline, the assignment's due time or the student's extension). */
  late: boolean;
  /** The GV or TA who counted it on time. */
  onTimeBy?: string;
};

/** The times that close a week (Vietnam time): homework is late after `saturdayDeadline`, and counts in a later week from Sunday `weekClosesAt`. */
export type WeekTimes = { saturdayDeadline: string; weekClosesAt: string };

/** Feature architecture §2.2 and §4.5: hạn tối thứ 7 23:59; the week closes Sunday 20:00 (BS-1). */
export const DEFAULT_WEEK_TIMES: WeekTimes = { saturdayDeadline: "23:59", weekClosesAt: "20:00" };

const MINUTE = 60_000;

function at(date: string, hhmm: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const { h, m: min } = parseHm(hhmm);
  return vnDate(y, m, d, h, min);
}

/** The ISO week after `isoWeek`. */
export function nextIsoWeek(isoWeek: string): string {
  const [y, m, d] = addDays(mondayOfIsoWeek(isoWeek), 7).split("-").map(Number) as [number, number, number];
  return isoWeekVn(vnDate(y, m, d, 12));
}

/** The Saturday deadline of a week, as an instant (the deadline's minute still counts as on time). */
export function saturdayDeadlineOf(isoWeek: string, times: WeekTimes): Date {
  return at(addDays(mondayOfIsoWeek(isoWeek), 5), times.saturdayDeadline);
}

/** The instant a week closes (Sunday `weekClosesAt`); work received from then on counts in a later week. */
export function weekClosesAt(isoWeek: string, times: WeekTimes): Date {
  return at(addDays(mondayOfIsoWeek(isoWeek), 6), times.weekClosesAt);
}

/** The week that is open at `t`: its ISO week, or the next one from Sunday's closing time. */
export function openWeekAt(t: Date, times: WeekTimes): string {
  const week = isoWeekVn(t);
  return t.getTime() >= weekClosesAt(week, times).getTime() ? nextIsoWeek(week) : week;
}

/** True when `t` is after the minute of `due` (a deadline written 23:59 still takes work at 23:59:59). */
const after = (t: Date, due: Date): boolean => t.getTime() >= due.getTime() + MINUTE;

type SubmissionRow = {
  id: string;
  student_id: string;
  class_id: string;
  for_week: string;
  iso_week: string;
  assignment_id: string | null;
  media_json: string;
  received_at: string;
  source_msg_id: string;
  classified_by: string;
  confidence: number;
  late: number;
  on_time_by: string | null;
};

function toSubmission(r: SubmissionRow): Submission {
  const s: Submission = {
    id: r.id,
    studentId: r.student_id,
    classId: r.class_id,
    isoWeek: r.iso_week,
    forWeek: r.for_week,
    mediaIds: JSON.parse(r.media_json) as string[],
    receivedAt: new Date(r.received_at),
    sourceMsgId: r.source_msg_id,
    classifiedBy: r.classified_by as ClassifiedBy,
    confidence: r.confidence,
    late: r.late === 1,
  };
  if (r.assignment_id !== null) s.assignmentId = r.assignment_id;
  if (r.on_time_by !== null) s.onTimeBy = r.on_time_by;
  return s;
}

export type NewSubmission = {
  studentId: string;
  classId: string;
  /** The week the work is for. */
  isoWeek: string;
  assignmentId?: string;
  mediaIds: string[];
  receivedAt: Date;
  sourceMsgId: string;
  classifiedBy: ClassifiedBy;
  confidence: number;
};

/**
 * Homework received (pack table `p_linglot_submissions`). The store decides two things itself, so every feature agrees:
 * whether the work is late, and which week it counts in. Vinh never marks work on time or grants more time; `mark` and
 * `extend` are for the GV or TA (decision 5).
 */
export class SubmissionStore {
  private readonly db: Db;
  private readonly clock: Pick<Clock, "now">;
  private readonly emit: LinglotEmit;
  private readonly times: (classId: string) => WeekTimes;

  constructor(o: { db: Db; clock: Pick<Clock, "now">; emit: LinglotEmit; times?: (classId: string) => WeekTimes }) {
    this.db = o.db;
    this.clock = o.clock;
    this.emit = o.emit;
    this.times = o.times ?? (() => DEFAULT_WEEK_TIMES);
  }

  /**
   * Records homework and emits `submission.recorded`. Late when received after the week's Saturday deadline (or the
   * assignment's own due time when that is later), unless the GV or TA gave the student an extension that covers it.
   * Work received after the week closed (Sunday 21:00) counts in the week open at that time. The same source message
   * twice returns the first record and emits nothing.
   */
  record(s: NewSubmission): Submission {
    const existing = this.bySource(s.sourceMsgId);
    if (existing) return existing;
    const { isoWeek, late } = this.place(s);
    const id = randomUUID();
    this.db
      .prepare(
        "INSERT INTO p_linglot_submissions (id, student_id, class_id, for_week, iso_week, assignment_id, media_json, received_at, source_msg_id, classified_by, confidence, late, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(id, s.studentId, s.classId, s.isoWeek, isoWeek, s.assignmentId ?? null, JSON.stringify([...new Set(s.mediaIds)]), s.receivedAt.toISOString(), s.sourceMsgId, s.classifiedBy, s.confidence, late ? 1 : 0, this.clock.now().toISOString());
    const rec = this.get(id) as Submission;
    this.emit("submission.recorded", {
      id,
      studentId: rec.studentId,
      classId: rec.classId,
      isoWeek: rec.isoWeek,
      ...(rec.assignmentId === undefined ? {} : { assignmentId: rec.assignmentId }),
      late: rec.late,
      classifiedBy: rec.classifiedBy,
    });
    return rec;
  }

  /** Adds pages (media) to a submission, e.g. more photos of the same burst; ids already there are kept once. */
  addMedia(id: string, mediaIds: string[]): Submission {
    const s = this.get(id);
    if (!s) throw new Error(`Unknown submission ${id}`);
    const media = [...new Set([...s.mediaIds, ...mediaIds])];
    this.db.prepare("UPDATE p_linglot_submissions SET media_json = ? WHERE id = ?").run(JSON.stringify(media), id);
    return { ...s, mediaIds: media };
  }

  /** The times that close the class's weeks (its Saturday deadline and Sunday close). */
  weekTimes(classId: string): WeekTimes {
    return this.times(classId);
  }

  /**
   * Sets which assignment a recorded submission is for, once it is known better (the vision tier read the pages). The
   * late flag and the week it counts in are worked out again from the time it was received, as `record` does; work a GV
   * or TA counted on time stays on time. Emits nothing (`submission.recorded` was emitted when it arrived).
   */
  reclassify(id: string, c: { assignmentId?: string; isoWeek: string; classifiedBy: ClassifiedBy; confidence: number }): Submission {
    const s = this.get(id);
    if (!s) throw new Error(`Unknown submission ${id}`);
    const { isoWeek, late } = this.place({
      studentId: s.studentId,
      classId: s.classId,
      isoWeek: c.isoWeek,
      ...(c.assignmentId === undefined ? {} : { assignmentId: c.assignmentId }),
      mediaIds: s.mediaIds,
      receivedAt: s.receivedAt,
      sourceMsgId: s.sourceMsgId,
      classifiedBy: c.classifiedBy,
      confidence: c.confidence,
    });
    this.db
      .prepare("UPDATE p_linglot_submissions SET assignment_id = ?, for_week = ?, iso_week = ?, late = ?, classified_by = ?, confidence = ? WHERE id = ?")
      .run(c.assignmentId ?? null, c.isoWeek, isoWeek, late && s.onTimeBy === undefined ? 1 : 0, c.classifiedBy, c.confidence, id);
    return this.get(id) as Submission;
  }

  get(id: string): Submission | undefined {
    const r = this.db.prepare("SELECT * FROM p_linglot_submissions WHERE id = ?").get(id) as SubmissionRow | undefined;
    return r ? toSubmission(r) : undefined;
  }

  bySource(sourceMsgId: string): Submission | undefined {
    const r = this.db.prepare("SELECT * FROM p_linglot_submissions WHERE source_msg_id = ?").get(sourceMsgId) as SubmissionRow | undefined;
    return r ? toSubmission(r) : undefined;
  }

  /** The student's latest submission received at or after `since` (to group a burst of photos into one). */
  latestOf(studentId: string, since: Date): Submission | undefined {
    const r = this.db
      .prepare("SELECT * FROM p_linglot_submissions WHERE student_id = ? AND received_at >= ? ORDER BY received_at DESC, rowid DESC LIMIT 1")
      .get(studentId, since.toISOString()) as SubmissionRow | undefined;
    return r ? toSubmission(r) : undefined;
  }

  /** The submissions that count in a class's week, oldest first. */
  forWeek(classId: string, isoWeek: string): Submission[] {
    const rows = this.db.prepare("SELECT * FROM p_linglot_submissions WHERE class_id = ? AND iso_week = ? ORDER BY received_at, rowid").all(classId, isoWeek) as SubmissionRow[];
    return rows.map(toSubmission);
  }

  /** Late work received in [from, to), every class, oldest first (for the morning message). */
  lateBetween(from: Date, to: Date): Submission[] {
    const rows = this.db
      .prepare("SELECT * FROM p_linglot_submissions WHERE late = 1 AND received_at >= ? AND received_at < ? ORDER BY received_at, rowid")
      .all(from.toISOString(), to.toISOString()) as SubmissionRow[];
    return rows.map(toSubmission);
  }

  /**
   * A GV or TA says the student did this work ("nhận qua tin riêng rồi", "tính đúng hạn cho bạn"). When nothing of the
   * student for that week (and assignment, when named) is recorded, one submission is added as `person`; with `onTime`,
   * every matching submission is counted on time. Returns the matching submissions. Safe to repeat.
   */
  mark(m: { studentId: string; classId: string; isoWeek: string; assignmentId?: string; onTime?: boolean; by: string }): Submission[] {
    const matching = (): Submission[] =>
      (
        this.db
          .prepare("SELECT * FROM p_linglot_submissions WHERE student_id = ? AND class_id = ? AND (for_week = ? OR iso_week = ?) ORDER BY received_at, rowid")
          .all(m.studentId, m.classId, m.isoWeek, m.isoWeek) as SubmissionRow[]
      )
        .map(toSubmission)
        .filter((s) => m.assignmentId === undefined || s.assignmentId === m.assignmentId);
    if (matching().length === 0) {
      this.record({
        studentId: m.studentId,
        classId: m.classId,
        isoWeek: m.isoWeek,
        ...(m.assignmentId === undefined ? {} : { assignmentId: m.assignmentId }),
        mediaIds: [],
        receivedAt: this.clock.now(),
        sourceMsgId: `mark:${m.classId}:${m.isoWeek}:${m.studentId}:${m.assignmentId ?? ""}`,
        classifiedBy: "person",
        confidence: 1,
      });
    }
    if (m.onTime) {
      for (const s of matching()) {
        if (s.onTimeBy === undefined) this.db.prepare("UPDATE p_linglot_submissions SET late = 0, on_time_by = ? WHERE id = ?").run(m.by, s.id);
      }
    }
    return matching();
  }

  /**
   * Gives the student until `dueAt` for one assignment (the latest extension counts). Submissions of that assignment
   * already recorded are looked at again: those the extension now covers are no longer late and count in the week they
   * were for.
   */
  extend(studentId: string, assignmentId: string, dueAt: Date, by: string): void {
    this.db
      .prepare(
        "INSERT INTO p_linglot_extensions (student_id, assignment_id, due_at, given_by, given_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (student_id, assignment_id) DO UPDATE SET due_at = excluded.due_at, given_by = excluded.given_by, given_at = excluded.given_at",
      )
      .run(studentId, assignmentId, dueAt.toISOString(), by, this.clock.now().toISOString());
    const rows = this.db.prepare("SELECT * FROM p_linglot_submissions WHERE student_id = ? AND assignment_id = ? AND late = 1").all(studentId, assignmentId) as SubmissionRow[];
    for (const s of rows.map(toSubmission)) {
      if (!after(s.receivedAt, dueAt)) this.db.prepare("UPDATE p_linglot_submissions SET late = 0, iso_week = for_week WHERE id = ?").run(s.id);
    }
  }

  /** The extension the student has for an assignment, if any. */
  extensionOf(studentId: string, assignmentId: string): { dueAt: Date; by: string } | undefined {
    const r = this.db.prepare("SELECT due_at, given_by FROM p_linglot_extensions WHERE student_id = ? AND assignment_id = ?").get(studentId, assignmentId) as
      | { due_at: string; given_by: string }
      | undefined;
    return r ? { dueAt: new Date(r.due_at), by: r.given_by } : undefined;
  }

  /** Which week the work counts in, and whether it is late. */
  private place(s: NewSubmission): { isoWeek: string; late: boolean } {
    const times = this.times(s.classId);
    const ext = s.assignmentId === undefined ? undefined : this.extensionOf(s.studentId, s.assignmentId);
    if (ext && !after(s.receivedAt, ext.dueAt)) return { isoWeek: s.isoWeek, late: false };
    let due = saturdayDeadlineOf(s.isoWeek, times);
    if (s.assignmentId !== undefined) {
      const a = this.db.prepare("SELECT due_at FROM p_linglot_assignments WHERE id = ?").get(s.assignmentId) as { due_at: string } | undefined;
      if (a && new Date(a.due_at).getTime() > due.getTime()) due = new Date(a.due_at);
    }
    const open = openWeekAt(s.receivedAt, times);
    return { isoWeek: open > s.isoWeek ? open : s.isoWeek, late: after(s.receivedAt, due) };
  }
}

