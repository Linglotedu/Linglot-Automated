import type { Clock, Db } from "@linglot/core";
import { resolveName, type RosterName } from "../matching.js";
import { addDays, type SessionCalendar, type SessionRecord } from "./calendar.js";
import type { NoticeStore } from "./notices.js";
import type { StudentStore } from "../students.js";

/** One session a student missed. `excused` when the family told Vinh (an absence or excuse notice for that day). */
export type Absence = { sessionId: string; date: string; n?: number; excused: boolean };

const DAY = 86_400_000;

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
 * wrote them, matched to the class list: only a sure match counts, an unsure one is never an absence), a person's own
 * correction (`p_linglot_absences`), and the families' absence notices, which make an absence excused.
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

  /** True when the family told Vinh the child would miss (or missed) that day: an absence or excuse notice from the day before to the day itself. */
  excused(studentId: string, date: string): boolean {
    const own = this.db.prepare("SELECT excused FROM p_linglot_absences WHERE student_id = ? AND session_id IN (SELECT id FROM p_linglot_sessions WHERE date = ?) AND present = 0").get(studentId, date) as
      | { excused: number }
      | undefined;
    if (own?.excused === 1) return true;
    const from = vnMidnight(addDays(date, -1));
    const to = new Date(vnMidnight(date).getTime() + DAY);
    return this.notices.since(from, { studentId }).some((x) => (x.kind === "absence" || x.kind === "excuse") && x.at.getTime() < to.getTime());
  }

  /**
   * The sessions the student missed among the class's last `lastSessions` held sessions (only those since the student
   * joined), oldest first, each marked excused or not.
   */
  absences(studentId: string, lastSessions: number, before?: Date): Absence[] {
    const st = this.students.get(studentId);
    if (!st) return [];
    // A student added after the class's first list joined then: sessions before it are not theirs. Students of the first
    // list count from the start.
    const r = this.db
      .prepare("SELECT created_at, (SELECT MIN(created_at) FROM p_linglot_students WHERE class_id = s.class_id) AS first FROM p_linglot_students s WHERE id = ?")
      .get(studentId) as { created_at: string; first: string } | undefined;
    const since = r && r.created_at > r.first ? new Date(r.created_at).getTime() : 0;
    const out: Absence[] = [];
    for (const s of this.lastHeld(st.classId, lastSessions, before)) {
      if (s.endAt.getTime() < since) continue;
      if (this.wasAbsent(studentId, s.id) !== true) continue;
      out.push({ sessionId: s.id, date: s.date, ...(s.n !== undefined ? { n: s.n } : {}), excused: this.excused(studentId, s.date) });
    }
    return out;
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
