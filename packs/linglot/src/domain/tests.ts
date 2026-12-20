import { isoWeekVn, type Clock, type Db } from "@linglot/core";
import { DEFAULT_CYCLE_LENGTH, type SessionCalendar, type SessionRecord } from "./calendar.js";
import type { ClassStore } from "./classes.js";
import type { Exam, ExamKind } from "./exams.js";
import type { ScoreStore } from "./scores.js";
import type { StudentStore } from "../students.js";
import { nextIsoWeek } from "./submissions.js";

/** The midterm's session number in a cycle of `length`: `at` when set (1…length), else half the cycle rounded up (13 of 26, 10 of 20). */
export function midtermOf(length: number, at = 0): number {
  if (at >= 1 && at <= length) return at;
  return Math.ceil(length / 2);
}

/** The final's session number in a cycle of `length`: `at` when set (1…length), else the last session. */
export const finalOf = (length: number, at = 0): number => (at >= 1 && at <= length ? at : length);

/** What was entered for one test: students with a test score, and of them with a comment. */
export type TestEntries = { scores: number; comments: number; missing: { id: string; name: string }[] };

/** A cycle of a class: its midterm and final sessions (absent until the calendar has them) and what was entered. */
export type CycleTests = {
  classId: string;
  cycle: number;
  length: number;
  midtermN: number;
  finalN: number;
  midterm?: SessionRecord;
  final?: SessionRecord;
  students: number;
  midtermEntries: TestEntries;
  finalEntries: TestEntries;
  /** Test scores entered for the cycle's tests (midterm and final together). */
  scoresEntered: number;
};

/** A finished cycle as written once for BQL (Điều 8.3, 18). */
export type ClosedCycle = { classId: string; cycle: number; midtermSessionId?: string; finalSessionId?: string; students: number; midtermScores: number; finalScores: number; comments: number; closedAt: Date };

type SessionRow = { id: string };

const NONE: TestEntries = { scores: 0, comments: 0, missing: [] };

/**
 * Midterm and final tests of each class's cycle (GV-6, Điều 8, 18): which sessions they are (from the calendar's numbering,
 * so a cancelled session moves them as it moves every number), and the test scores and comments entered for them (scores
 * of kind `test` in the test's week; the comment is the score's remark). Finished cycles are written once
 * (`p_linglot_test_cycles`).
 */
export class TestCycles {
  private readonly db: Db;
  private readonly clock: Pick<Clock, "now">;
  private readonly classes: Pick<ClassStore, "get">;
  private readonly calendar: Pick<SessionCalendar, "get">;
  private readonly scores: Pick<ScoreStore, "forWeek">;
  private readonly students: Pick<StudentStore, "list">;

  constructor(o: {
    db: Db;
    clock: Pick<Clock, "now">;
    classes: Pick<ClassStore, "get">;
    calendar: Pick<SessionCalendar, "get">;
    scores: Pick<ScoreStore, "forWeek">;
    students: Pick<StudentStore, "list">;
  }) {
    this.db = o.db;
    this.clock = o.clock;
    this.classes = o.classes;
    this.calendar = o.calendar;
    this.scores = o.scores;
    this.students = o.students;
  }

  /** The planned or held session numbered `n` in the class's cycle, if the calendar has it. */
  sessionAt(classId: string, cycle: number, n: number): SessionRecord | undefined {
    const r = this.db.prepare("SELECT id FROM p_linglot_sessions WHERE class_id = ? AND cycle = ? AND n = ? AND status IN ('planned', 'held') ORDER BY start_at LIMIT 1").get(classId, cycle, n) as
      | SessionRow
      | undefined;
    return r ? this.calendar.get(r.id) : undefined;
  }

  /** The class's lesson on a day, if the calendar has one. */
  sessionOn(classId: string, date: string): SessionRecord | undefined {
    const r = this.db.prepare("SELECT id FROM p_linglot_sessions WHERE class_id = ? AND date = ? AND status IN ('planned', 'held') ORDER BY start_at LIMIT 1").get(classId, date) as SessionRow | undefined;
    return r ? this.calendar.get(r.id) : undefined;
  }

  /** Who has a test score (and a comment) in the week of the test session or the week after (scores typed a few days later). */
  entriesOf(s: SessionRecord): TestEntries {
    const roster = this.students.list(s.classId);
    const week = isoWeekVn(s.startAt);
    const tests = [week, nextIsoWeek(week)]
      .flatMap((w) => this.scores.forWeek(s.classId, w))
      .filter((x) => x.kind === "test" && (x.value !== undefined || x.level !== undefined));
    const scored = new Set(tests.map((x) => x.studentId));
    const commented = new Set(tests.filter((x) => (x.remark ?? "").trim() !== "").map((x) => x.studentId));
    return {
      scores: roster.filter((st) => scored.has(st.id)).length,
      comments: roster.filter((st) => commented.has(st.id)).length,
      missing: roster.filter((st) => !scored.has(st.id)).map((st) => ({ id: st.id, name: st.name })),
    };
  }

  /**
   * The cycle's tests and what was entered. `midtermAt`, `finalAt`: the settings (0 = half the cycle, the last session); `exam`: what
   * the class's plan or a teacher said, which goes before them.
   */
  forCycle(classId: string, cycle: number, o: { midtermAt?: number; finalAt?: number; exam?: (kind: ExamKind) => Exam | undefined } = {}): CycleTests {
    const length = Math.max(1, this.classes.get(classId)?.cycleLength ?? DEFAULT_CYCLE_LENGTH);
    const place = (kind: ExamKind, guess: number): { n: number; session: SessionRecord | undefined } => {
      const said = o.exam?.(kind);
      if (!said) return { n: guess, session: this.sessionAt(classId, cycle, guess) };
      const session = this.sessionOn(classId, said.date);
      return { n: said.n ?? session?.n ?? guess, session };
    };
    const { n: midtermN, session: midterm } = place("midterm", midtermOf(length, o.midtermAt));
    const { n: finalN, session: last } = place("final", finalOf(length, o.finalAt));
    const final = finalN === midtermN ? undefined : last;
    const midtermEntries = midterm && midterm.startAt.getTime() <= this.clock.now().getTime() ? this.entriesOf(midterm) : NONE;
    const finalEntries = final && final.startAt.getTime() <= this.clock.now().getTime() ? this.entriesOf(final) : NONE;
    return {
      classId,
      cycle,
      length,
      midtermN,
      finalN,
      ...(midterm ? { midterm } : {}),
      ...(final ? { final } : {}),
      students: this.students.list(classId).length,
      midtermEntries,
      finalEntries,
      scoresEntered: midtermEntries.scores + finalEntries.scores,
    };
  }

  /** The cycle a class is in now: that of its latest session that started, else its first planned one. */
  currentCycle(classId: string): number | undefined {
    const now = this.clock.now().toISOString();
    const r = (this.db.prepare("SELECT cycle FROM p_linglot_sessions WHERE class_id = ? AND cycle IS NOT NULL AND start_at <= ? ORDER BY start_at DESC LIMIT 1").get(classId, now) ??
      this.db.prepare("SELECT cycle FROM p_linglot_sessions WHERE class_id = ? AND cycle IS NOT NULL ORDER BY start_at LIMIT 1").get(classId)) as { cycle: number } | undefined;
    return r?.cycle;
  }

  /** Writes the finished cycle once; false when it was written before. */
  close(c: Omit<ClosedCycle, "closedAt">): boolean {
    return (
      this.db
        .prepare(
          `INSERT INTO p_linglot_test_cycles (class_id, cycle, midterm_session_id, final_session_id, students, midterm_scores, final_scores, comments, closed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        )
        .run(c.classId, c.cycle, c.midtermSessionId ?? null, c.finalSessionId ?? null, c.students, c.midtermScores, c.finalScores, c.comments, this.clock.now().toISOString()).changes > 0
    );
  }

  /** Finished cycles written in [from, to), oldest first (for the monthly report). */
  closedBetween(from: Date, to: Date): ClosedCycle[] {
    const rows = this.db.prepare("SELECT * FROM p_linglot_test_cycles WHERE closed_at >= ? AND closed_at < ? ORDER BY closed_at, class_id").all(from.toISOString(), to.toISOString()) as {
      class_id: string;
      cycle: number;
      midterm_session_id: string | null;
      final_session_id: string | null;
      students: number;
      midterm_scores: number;
      final_scores: number;
      comments: number;
      closed_at: string;
    }[];
    return rows.map((r) => ({
      classId: r.class_id,
      cycle: r.cycle,
      ...(r.midterm_session_id !== null ? { midtermSessionId: r.midterm_session_id } : {}),
      ...(r.final_session_id !== null ? { finalSessionId: r.final_session_id } : {}),
      students: r.students,
      midtermScores: r.midterm_scores,
      finalScores: r.final_scores,
      comments: r.comments,
      closedAt: new Date(r.closed_at),
    }));
  }
}
