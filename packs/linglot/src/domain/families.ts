import { vnDate, type Clock, type Db, type Directory, type GroupRecord } from "@linglot/core";
import { addDays, vnDay, weekdayOf } from "./calendar.js";
import type { LinglotEmit } from "./events.js";
import { FeatureReads } from "./feature-reads.js";

/** Kinds of group that belong to one student's family. */
const FAMILY_KINDS = new Set(["private", "one_to_one"]);

/** A family thread whose student and class are confirmed, by a person or by a plain name on the class's list (M23). A doubtful match never counts. */
function confirmedFamily(g: GroupRecord | null): { studentId: string; classId: string } | undefined {
  if (!g?.active || !g.confirmed || !FAMILY_KINDS.has(g.kind)) return undefined;
  if (g.classId === undefined || g.subjectId === undefined) return undefined;
  return { studentId: g.subjectId, classId: g.classId };
}

/** The end of a pause nobody gave an end. */
export const NO_END = new Date("9999-12-31T00:00:00.000Z");

/** The reason of a pause that ends with a reminder on Saturday evening. */
const EXCUSED = "excused";

/** When nudges to a student are paused, by whom and why. */
export type Pause = { studentId: string; until: Date; by: string; reason: string; at: Date };

/**
 * Students' families: which child a family thread is about, and whether the bot should leave the child alone for a
 * while. The mapping comes from the directory (group registry), which confirms only a certain match
 * (one child, one group); a doubtful one is asked about and never sends a child's homework or grades to another family (M23).
 */
export class Families {
  private readonly db: Db;
  private readonly clock: Pick<Clock, "now">;
  private readonly directory: Pick<Directory, "group" | "groupsOfSubject" | "voiceOn" | "setVoice">;
  private readonly emit: LinglotEmit;

  constructor(o: { db: Db; clock: Pick<Clock, "now">; directory: Pick<Directory, "group" | "groupsOfSubject" | "voiceOn" | "setVoice">; emit?: LinglotEmit }) {
    this.emit = o.emit ?? (() => undefined);
    this.db = o.db;
    this.clock = o.clock;
    this.directory = o.directory;
  }

  /** The student and class of a family thread (private or 1-1 group); undefined unless the mapping is confirmed. */
  childOf(threadId: string): { studentId: string; classId: string } | undefined {
    return confirmedFamily(this.directory.group(threadId));
  }

  /**
   * The one confirmed family thread of a student, a private group before a 1-1 group; undefined when there is none or more
   * than one (nothing is guessed).
   */
  familyOf(studentId: string): { threadId: string; classId: string } | undefined {
    const found = this.directory.groupsOfSubject(studentId).flatMap((g) => {
      const f = confirmedFamily(g);
      return f?.studentId === studentId ? [{ threadId: g.zaloId, classId: f.classId, kind: g.kind }] : [];
    });
    const own = found.filter((f) => f.kind === "private");
    const list = own.length > 0 ? own : found;
    const only = list.length === 1 ? list[0] : undefined;
    return only && { threadId: only.threadId, classId: only.classId };
  }

  /** Since when he reads the student's own group: what was handed in there before that he never saw. */
  readSince(studentId: string): Date | undefined {
    const f = this.familyOf(studentId);
    return f && this.directory.group(f.threadId)?.since;
  }

  /** Whether he has read all that was written in the student's own group in that week, also what came before he joined it. */
  readBack(studentId: string, isoWeek: string): boolean {
    const f = this.familyOf(studentId);
    return f !== undefined && new FeatureReads({ db: this.db }).readBack(f.threadId, isoWeek);
  }

  /** May Vinh write in this student's private group? Yes, unless the management told him to stop. */
  isOn(studentId: string): boolean {
    const f = this.familyOf(studentId);
    return f !== undefined && this.directory.voiceOn(f.threadId);
  }

  /** Vinh writes in the student's private group again. False when there is no such group. */
  turnOn(studentId: string, by: string): boolean {
    return this.setVoice(studentId, true, by);
  }

  /** Vinh stops writing in every group of this family, also one nobody is sure about yet. False when there is none. */
  turnOff(studentId: string, by: string): boolean {
    return this.setVoice(studentId, false, by);
  }

  private setVoice(studentId: string, on: boolean, by: string): boolean {
    const groups = this.directory.groupsOfSubject(studentId).filter((g) => FAMILY_KINDS.has(g.kind));
    for (const g of groups) this.directory.setVoice(g.zaloId, on, by);
    return groups.length > 0;
  }

  /** Stops reminding the student with no end (sick): only `back` ends it, when the teacher says they are in class again. */
  pauseUntilBack(studentId: string, by: string, reason: string): void {
    this.pause(studentId, NO_END, by, reason);
  }

  /** The student is back: ends any pause and says so (`child.back`). False when none was running. */
  back(studentId: string, classId: string, by: string): boolean {
    if (!this.resume(studentId, by)) return false;
    this.emit("child.back", { studentId, classId, by, at: this.clock.now() });
    return true;
  }

  /**
   * Pauses nudges to the student until `until`. A pause already running to a later time is kept (an automatic 48-hour
   * pause never shortens a longer one a person set); `resume` ends any pause. Safe to repeat.
   */
  pause(studentId: string, until: Date, by: string, reason: string): void {
    const current = this.pausedUntil(studentId);
    if (current !== undefined && current.getTime() >= until.getTime()) return;
    this.db
      .prepare(
        "INSERT INTO p_linglot_pauses (student_id, until, paused_by, reason, paused_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (student_id) DO UPDATE SET until = excluded.until, paused_by = excluded.paused_by, reason = excluded.reason, paused_at = excluded.paused_at",
      )
      .run(studentId, until.toISOString(), by, reason, this.clock.now().toISOString());
  }

  /** Until when a child with a good reason for late work is left alone: Saturday 19:30 of this week; undefined once that has passed. */
  excusedUntil(now: Date): Date | undefined {
    const day = vnDay(now);
    const [y, m, d] = addDays(day, 6 - weekdayOf(day)).split("-").map(Number) as [number, number, number];
    const until = vnDate(y, m, d, 19, 30);
    return until.getTime() > now.getTime() ? until : undefined;
  }

  /** Leaves a child alone until then for a good reason (exams…); a longer pause stays. */
  excuse(studentId: string, until: Date, by: string): void {
    this.pause(studentId, until, by, EXCUSED);
  }

  isExcused(studentId: string): boolean {
    return this.pauseOf(studentId)?.reason === EXCUSED;
  }

  /** The children whose excuse ended at `at`: they are reminded then. */
  excusedTo(at: Date): Set<string> {
    const rows = this.db.prepare("SELECT student_id FROM p_linglot_pauses WHERE reason = ? AND until = ?").all(EXCUSED, at.toISOString()) as { student_id: string }[];
    return new Set(rows.map((r) => r.student_id));
  }

  /** Ends the student's pause now; false when there was none running. */
  resume(studentId: string, by: string): boolean {
    if (this.pausedUntil(studentId) === undefined) return false;
    const now = this.clock.now().toISOString();
    this.db.prepare("UPDATE p_linglot_pauses SET until = ?, paused_by = ?, reason = 'resumed', paused_at = ? WHERE student_id = ?").run(now, by, now, studentId);
    return true;
  }

  /** The end of the student's pause while it runs; undefined when the student is not paused. */
  pausedUntil(studentId: string): Date | undefined {
    return this.pauseOf(studentId)?.until;
  }

  /** The running pause with who set it and why; undefined when the student is not paused. */
  pauseOf(studentId: string): Pause | undefined {
    const r = this.db.prepare("SELECT * FROM p_linglot_pauses WHERE student_id = ?").get(studentId) as
      | { student_id: string; until: string; paused_by: string; reason: string; paused_at: string }
      | undefined;
    if (!r) return undefined;
    const until = new Date(r.until);
    if (until.getTime() <= this.clock.now().getTime()) return undefined;
    return { studentId: r.student_id, until, by: r.paused_by, reason: r.reason, at: new Date(r.paused_at) };
  }
}
