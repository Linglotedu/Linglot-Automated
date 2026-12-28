import type { Clock, Db } from "@linglot/core";
import { resolveName, type RosterName } from "../matching.js";
import { addDays, type SessionCalendar, type SessionRecord } from "./calendar.js";
import type { NoticeKind } from "./events.js";
import type { NoticeStore } from "./notices.js";
import type { StudentStore } from "../students.js";

/** One session a student missed. `excused` when the family told Vinh (an absence or excuse notice for that day). */
export type Absence = { sessionId: string; date: string; n?: number; excused: boolean };

const DAY = 86_400_000;
/** How long ahead a family may tell of an absence. */
const TOLD_AHEAD_DAYS = 90;

/** `set_by` of an absence read from the class file; a person's own correction is never replaced by it. */
const FROM_FILE = "file:danh-sach";

/** The Vietnam midnight (UTC+7, no daylight saving) that starts `date` (yyyy-mm-dd). */
const vnMidnight = (date: string): Date => new Date(`${date}T00:00:00+07:00`);

/**
 * The student an absentee's name in a report is: a sure match of the full name, or the end of a name only one student of
 * the class has ("Minh", "Đức Minh"), as typed names are read everywhere in the pack. A name two students could be, or none,
 * is undefined: an unsure match is never counted as an absence.
 */
export function absenteeOf(name: string, roster: RosterName[]): string | undefined {
  if (name.trim() === "") return undefined;
  const r = resolveName(name, roster);
  return r.ok ? r.student.id : undefined;
}

/**
 * Who was absent from which session, read from what Phases 1–2 record: the absentees of each lesson report (names as the GV
 * wrote them, matched to the class list: only a sure match counts, an unsure one is never an absence), the attendance of the
 * class file and a person's own correction (both in `p_linglot_absences`), and the families' absence notices, which make an
 * absence excused.
 */
export class Attendance {
  private readonly db: Db;
  private readonly clock: Pick<Clock, "now">;
  private readonly calendar: Pick<SessionCalendar, "get" | "reportOf">;
  private readonly students: Pick<StudentStore, "get" | "list">;
  private readonly notices: Pick<NoticeStore, "since">;

  constructor(o: {
    db: Db;
    clock: Pick<Clock, "now">;
    calendar: Pick<SessionCalendar, "get" | "reportOf">;
    students: Pick<StudentStore, "get" | "list">;
    notices: Pick<NoticeStore, "since">;
  }) {
    this.db = o.db;
    this.clock = o.clock;
    this.calendar = o.calendar;
    this.students = o.students;
    this.notices = o.notices;
  }

  /** The class's last `n` held sessions (a report arrived) that started before `before` (default now), oldest first. */
  lastHeld(classId: string, n: number, before?: Date): SessionRecord[] {
    const ids = this.db
      .prepare("SELECT id FROM p_linglot_sessions WHERE class_id = ? AND status = 'held' AND start_at < ? ORDER BY start_at DESC LIMIT ?")
      .all(classId, (before ?? this.clock.now()).toISOString(), Math.max(0, Math.floor(n))) as { id: string }[];
    return ids
      .map((r) => this.calendar.get(r.id))
      .filter((s): s is SessionRecord => s !== undefined)
      .reverse();
  }

  /**
   * True, false, or undefined (not known) for whether the student was absent from the session: a person's correction
   * first, then the report's absentees matched to the class list (a match below the sure line is not counted).
   */
  wasAbsent(studentId: string, sessionId: string): boolean | undefined {
    const own = this.db.prepare("SELECT present FROM p_linglot_absences WHERE session_id = ? AND student_id = ?").get(sessionId, studentId) as { present: number } | undefined;
    if (own) return own.present === 0;
    const s = this.calendar.get(sessionId);
    const report = this.calendar.reportOf(sessionId);
    if (!s || !report) return undefined;
    const roster = this.students.list(s.classId).map((x) => ({ id: x.id, name: x.name }));
    return report.absentees.some((name) => absenteeOf(name, roster) === studentId);
  }

  /** True when the family told Vinh the child would miss (or missed) that day, or gave a reason for coming late or not at all. */
  excused(studentId: string, date: string): boolean {
    return this.told(studentId, date, ["absence", "excuse"]);
  }

  /** True when they said the child would not be there: “xin vào muộn” is no absence. */
  away(studentId: string, date: string): boolean {
    return this.told(studentId, date, ["absence"]);
  }

  /** A notice for that day, or one that names no day, from the day before to the day itself. */
  private told(studentId: string, date: string, kinds: readonly NoticeKind[]): boolean {
    const own = this.db.prepare("SELECT excused FROM p_linglot_absences WHERE student_id = ? AND session_id IN (SELECT id FROM p_linglot_sessions WHERE date = ?) AND present = 0").get(studentId, date) as
      | { excused: number }
      | undefined;
    if (own?.excused === 1) return true;
    const from = vnMidnight(addDays(date, -1));
    const to = new Date(vnMidnight(date).getTime() + DAY);
    return this.notices.since(vnMidnight(addDays(date, -TOLD_AHEAD_DAYS)), { studentId }).some((x) =>
      kinds.includes(x.kind) && (x.days !== undefined ? x.days.from <= date && date <= x.days.to : x.at >= from && x.at < to));
  }

  /**
   * The sessions the student missed among the class's last `lastSessions` held sessions (only those since the student
   * joined), oldest first, each marked excused or not.
   */
  absences(studentId: string, lastSessions: number, before?: Date): Absence[] {
    const st = this.students.get(studentId);
    if (!st) return [];
    const since = this.joinedAt(studentId);
    const out: Absence[] = [];
    for (const s of this.lastHeld(st.classId, lastSessions, before)) {
      if (s.endAt.getTime() < since) continue;
      if (this.wasAbsent(studentId, s.id) !== true) continue;
      out.push({ sessionId: s.id, date: s.date, ...(s.n !== undefined ? { n: s.n } : {}), excused: this.excused(studentId, s.date) });
    }
    return out;
  }

  /** A student added after the class's first list joined then: sessions before it are not theirs. Those of the first list count from the start (0). */
  private joinedAt(studentId: string): number {
    const r = this.db
      .prepare("SELECT created_at, (SELECT MIN(created_at) FROM p_linglot_students WHERE class_id = s.class_id) AS first FROM p_linglot_students s WHERE id = ?")
      .get(studentId) as { created_at: string; first: string } | undefined;
    return r && r.created_at > r.first ? new Date(r.created_at).getTime() : 0;
  }

  /**
   * The lessons the student missed one after the other, as runs of two or more, among the class's last `lessons` lessons that
   * are over: by the report, the class file, or, while no report says who was there, the family's own notice. A lesson nobody
   * said anything about ends a run, so a gap in what is known is never counted as an absence.
   */
  missedInARow(studentId: string, lessons: number): SessionRecord[][] {
    const st = this.students.get(studentId);
    if (!st) return [];
    const ids = this.db
      .prepare("SELECT id FROM p_linglot_sessions WHERE class_id = ? AND status IN ('planned', 'held') AND end_at <= ? ORDER BY start_at DESC LIMIT ?")
      .all(st.classId, this.clock.now().toISOString(), lessons) as { id: string }[];
    const since = this.joinedAt(studentId);
    const runs: SessionRecord[][] = [];
    let run: SessionRecord[] = [];
    for (const s of ids.reverse().map((r) => this.calendar.get(r.id)).filter((x): x is SessionRecord => x !== undefined && x.endAt.getTime() >= since)) {
      if (this.wasAbsent(studentId, s.id) ?? this.away(studentId, s.date)) {
        run.push(s);
        continue;
      }
      if (run.length > 1) runs.push(run);
      run = [];
    }
    if (run.length > 1) runs.push(run);
    return runs;
  }

  /**
   * Who the class file says was absent from a lesson (tab DANH SÁCH). Read again, it replaces what the file said before: a mark a
   * teacher corrected counts as corrected. What a person told Vinh about the same student stays.
   */
  fromFile(session: { id: string; classId: string }, absent: string[]): void {
    const had = (this.db.prepare("SELECT student_id FROM p_linglot_absences WHERE session_id = ? AND set_by = ?").all(session.id, FROM_FILE) as { student_id: string }[]).map((r) => r.student_id);
    if (had.length === absent.length && had.every((id) => absent.includes(id))) return;
    const at = this.clock.now().toISOString();
    this.db.transaction(() => {
      this.db.prepare("DELETE FROM p_linglot_absences WHERE session_id = ? AND set_by = ?").run(session.id, FROM_FILE);
      const add = this.db.prepare("INSERT INTO p_linglot_absences (session_id, student_id, class_id, present, excused, set_by, set_at) VALUES (?, ?, ?, 0, 0, ?, ?) ON CONFLICT DO NOTHING");
      for (const id of absent) add.run(session.id, id, session.classId, FROM_FILE, at);
    })();
  }

  /** A person's correction: the student was (or was not) at the session, excused or not. The latest one counts. */
  record(o: { sessionId: string; studentId: string; classId: string; present: boolean; excused?: boolean; by: string }): void {
    this.db
      .prepare(
        `INSERT INTO p_linglot_absences (session_id, student_id, class_id, present, excused, set_by, set_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (session_id, student_id) DO UPDATE SET present = excluded.present, excused = excluded.excused, set_by = excluded.set_by, set_at = excluded.set_at`,
      )
      .run(o.sessionId, o.studentId, o.classId, o.present ? 1 : 0, o.excused === true ? 1 : 0, o.by, this.clock.now().toISOString());
  }
}
