import type { Clock, Db, Directory, GroupRecord } from "@linglot/core";
import type { LinglotEmit } from "./events.js";

/** Kinds of group that belong to one student's family. */
const FAMILY_KINDS = new Set(["private", "one_to_one"]);

/** A family thread whose student and class a person confirmed (M23). A match by rule or sheet never counts. */
function confirmedFamily(g: GroupRecord | null): { studentId: string; classId: string } | undefined {
  if (!g?.active || !g.confirmed || !FAMILY_KINDS.has(g.kind)) return undefined;
  if (g.classId === undefined || g.subjectId === undefined) return undefined;
  return { studentId: g.subjectId, classId: g.classId };
}

/** The end of a pause nobody gave an end. */
export const NO_END = new Date("9999-12-31T00:00:00.000Z");

/** When nudges to a student are paused, by whom and why. */
export type Pause = { studentId: string; until: Date; by: string; reason: string; at: Date };

/**
 * Students' families: which child a family thread is about, and whether the bot should leave the child alone for a
 * while. The mapping comes from the directory (group registry); only a person's confirmation makes it usable, so one
 * wrong automatic match can never send a child's homework or grades to another family (M23).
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

  /** The student and class of a family thread (private or 1-1 group); undefined unless a person confirmed the mapping. */
  childOf(threadId: string): { studentId: string; classId: string } | undefined {
    return confirmedFamily(this.directory.group(threadId));
  }

  /** The one confirmed family thread of a student; undefined when there is none or more than one (nothing is guessed). */
  familyOf(studentId: string): { threadId: string; classId: string } | undefined {
    const found = this.directory.groupsOfSubject(studentId).flatMap((g) => {
      const f = confirmedFamily(g);
      return f?.studentId === studentId ? [{ threadId: g.zaloId, classId: f.classId }] : [];
    });
    return found.length === 1 ? found[0] : undefined;
  }

  /** May Vinh write in this student's private group? Only once the management said the family was told. */
  isOn(studentId: string): boolean {
    const f = this.familyOf(studentId);
    return f !== undefined && this.directory.voiceOn(f.threadId);
  }

  /** The family was told: Vinh writes in the student's one confirmed private group from now on. False when there is no such group. */
  turnOn(studentId: string, by: string): boolean {
    const f = this.familyOf(studentId);
    if (!f) return false;
    this.directory.setVoice(f.threadId, true, by);
    return true;
  }

  turnOff(studentId: string, by: string): boolean {
    const f = this.familyOf(studentId);
    if (!f) return false;
    this.directory.setVoice(f.threadId, false, by);
    return true;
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
