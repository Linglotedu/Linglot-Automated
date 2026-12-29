import { randomUUID } from "node:crypto";
import { isoWeekVn, vnDate, type Clock, type Db } from "@linglot/core";
import type { LinglotServices } from "../services.js";
import { addDays, atTime, vnDay } from "./calendar.js";
import type { AssignmentKind, LinglotEmit } from "./events.js";
import type { ImportSource } from "./imports.js";
import { onlyLacks } from "./scores.js";
import { parseHm } from "./text.js";
import { mondayOfIsoWeek, type Assignment } from "./weeks.js";

export type ClassifiedBy = "rule" | "ai" | "person";

/** Homework received from a student (feature architecture §2.1). */
export type Submission = {
  id: string;
  studentId: string;
  classId: string;
  /** The week the work is for. Work never moves to a later week (BS-1 §7). */
  isoWeek: string;
  /** The same week, under the name older readers use. */
  forWeek: string;
  /** Received after its week closed: it is kept, and not marked any more unless somebody says so. */
  closed: boolean;
  /** It counts as handed in: it came before the week closed, or the class counts what comes later too. */
  counts: boolean;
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

const TOLD = "mark:";
/** Handed in by a teacher's word only (in a chat, in the class's file): nothing of it reached him, and nobody said when. */
export const isToldOnly = (s: Pick<Submission, "sourceMsgId">): boolean => s.sourceMsgId.startsWith(TOLD);

/** The times that close a week (Vietnam time): homework is late after `saturdayDeadline`, and counts as not done from Sunday `weekClosesAt`, or with `lateCounts` as handed in without a mark. */
export type WeekTimes = { saturdayDeadline: string; weekClosesAt: string; lateCounts?: boolean };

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

/** The instant a week closes (Sunday `weekClosesAt`); work received from then on counts as not done. */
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

function toSubmission(r: SubmissionRow, closed: boolean, lateCounts: boolean): Submission {
  const s: Submission = {
    id: r.id,
    studentId: r.student_id,
    classId: r.class_id,
    isoWeek: r.for_week,
    forWeek: r.for_week,
    closed,
    counts: !closed || lateCounts,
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
  private readonly read = (r: SubmissionRow): Submission => toSubmission(r, this.isClosed(r), this.times(r.class_id).lateCounts === true);

  constructor(o: { db: Db; clock: Pick<Clock, "now">; emit: LinglotEmit; times?: (classId: string) => WeekTimes }) {
    this.db = o.db;
    this.clock = o.clock;
    this.emit = o.emit;
    this.times = o.times ?? (() => DEFAULT_WEEK_TIMES);
  }

  /**
   * Records homework and emits `submission.recorded`. Late when received after the week's Saturday deadline (or the
   * assignment's own due time when that is later), unless the GV or TA gave the student an extension that covers it.
   * Work received after the week closed (Sunday 20:00) is kept as `closed`: it counts as not done, and not for the next
   * week either. The same source message twice returns the first record and emits nothing.
   */
  record(s: NewSubmission): Submission {
    const existing = this.bySource(s.sourceMsgId);
    if (existing) return existing;
    const late = this.isLate(s);
    const id = randomUUID();
    this.db
      .prepare(
        "INSERT INTO p_linglot_submissions (id, student_id, class_id, for_week, iso_week, assignment_id, media_json, received_at, source_msg_id, classified_by, confidence, late, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(id, s.studentId, s.classId, s.isoWeek, s.isoWeek, s.assignmentId ?? null, JSON.stringify([...new Set(s.mediaIds)]), s.receivedAt.toISOString(), s.sourceMsgId, s.classifiedBy, s.confidence, late ? 1 : 0, this.clock.now().toISOString());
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

  /** Makes `mediaIds` the pages of a submission (a burst was sorted into its assignments). */
  setMedia(id: string, mediaIds: string[]): void {
    this.db.prepare("UPDATE p_linglot_submissions SET media_json = ? WHERE id = ?").run(JSON.stringify([...new Set(mediaIds)]), id);
  }

  /** The times that close the class's weeks (its Saturday deadline and Sunday close). */
  weekTimes(classId: string): WeekTimes {
    return this.times(classId);
  }

  /**
   * Sets which assignment a recorded submission is for, once it is known better (the vision tier read the pages). The
   * late flag is worked out again from the time it was received, as `record` does; work a GV or TA counted on time stays
   * on time. Emits `submission.moved` when it is for other homework now.
   */
  reclassify(id: string, c: { assignmentId?: string; isoWeek: string; classifiedBy: ClassifiedBy; confidence: number }): Submission {
    const s = this.get(id);
    if (!s) throw new Error(`Unknown submission ${id}`);
    const late = this.isLate({ classId: s.classId, studentId: s.studentId, isoWeek: c.isoWeek, receivedAt: s.receivedAt, ...(c.assignmentId === undefined ? {} : { assignmentId: c.assignmentId }) });
    this.db
      .prepare("UPDATE p_linglot_submissions SET assignment_id = ?, for_week = ?, iso_week = ?, late = ?, classified_by = ?, confidence = ? WHERE id = ?")
      .run(c.assignmentId ?? null, c.isoWeek, c.isoWeek, late && s.onTimeBy === undefined ? 1 : 0, c.classifiedBy, c.confidence, id);
    if (c.assignmentId !== s.assignmentId || c.isoWeek !== s.isoWeek) this.emit("submission.moved", { id, classId: s.classId, isoWeeks: [...new Set([s.isoWeek, c.isoWeek])] });
    return this.get(id) as Submission;
  }

  get(id: string): Submission | undefined {
    const r = this.db.prepare("SELECT * FROM p_linglot_submissions WHERE id = ?").get(id) as SubmissionRow | undefined;
    return r ? this.read(r) : undefined;
  }

  /** True while photos of this student are still to be looked at (a few minutes, or as long as the AI is away): nobody knows yet which work they are. */
  unseen(studentId: string): boolean {
    try {
      return this.db.prepare("SELECT 1 FROM f_submissions_bursts WHERE student_id = ? AND state <> 'done' LIMIT 1").get(studentId) !== undefined;
    } catch {
      return false; // the submissions feature is not loaded
    }
  }

  /** The student's Workbook for that week had come in by `at`. */
  workbookIn(classId: string, isoWeek: string, studentId: string, at: Date): boolean {
    return this.forWeek(classId, isoWeek, { closed: true }).some((s) => s.studentId === studentId && s.receivedAt.getTime() <= at.getTime() && this.kindOf(s) === "workbook");
  }

  /** What was handed in: the homework it was taken for, else what the photos were found to be. */
  private kindOf(s: Submission): string | undefined {
    if (s.assignmentId !== undefined) return (this.db.prepare("SELECT kind FROM p_linglot_assignments WHERE id = ?").get(s.assignmentId) as { kind: string } | undefined)?.kind;
    try {
      return (this.db.prepare("SELECT kind FROM f_submissions_bursts WHERE submission_id = ?").get(s.id) as { kind: string | null } | undefined)?.kind ?? undefined;
    } catch {
      return undefined; // the submissions feature is not loaded
    }
  }

  bySource(sourceMsgId: string): Submission | undefined {
    const r = this.db.prepare("SELECT * FROM p_linglot_submissions WHERE source_msg_id = ?").get(sourceMsgId) as SubmissionRow | undefined;
    return r ? this.read(r) : undefined;
  }

  /** What was recorded as handed in turned out to be no homework at all (a picture of the class's own table): it is as if it had not come. */
  drop(id: string): void {
    const s = this.get(id);
    if (!s) return;
    this.db.prepare("DELETE FROM p_linglot_submissions WHERE id = ?").run(id);
    this.emit("submission.moved", { id, classId: s.classId, isoWeeks: [s.isoWeek] });
  }

  /** The student's latest submission received at or after `since` (to group a burst of photos into one). */
  latestOf(studentId: string, since: Date): Submission | undefined {
    const r = this.db
      .prepare("SELECT * FROM p_linglot_submissions WHERE student_id = ? AND received_at >= ? ORDER BY received_at DESC, rowid DESC LIMIT 1")
      .get(studentId, since.toISOString()) as SubmissionRow | undefined;
    return r ? this.read(r) : undefined;
  }

  /** When this class's first homework reached him; what was handed in before that he never saw. */
  firstOf(classId: string): Date | undefined {
    const r = this.db.prepare("SELECT MIN(received_at) AS at FROM p_linglot_submissions WHERE class_id = ?").get(classId) as { at: string | null };
    return r.at === null ? undefined : new Date(r.at);
  }

  /** The submissions that count in a class's week, oldest first. `closed`: also those received after the week closed. */
  forWeek(classId: string, isoWeek: string, o: { closed?: boolean } = {}): Submission[] {
    const rows = this.db.prepare("SELECT * FROM p_linglot_submissions WHERE class_id = ? AND for_week = ? ORDER BY received_at, rowid").all(classId, isoWeek) as SubmissionRow[];
    return rows.map(this.read).filter((s) => o.closed === true || !s.closed);
  }

  /**
   * A GV or TA says the student did this work ("nhận qua tin riêng rồi", "tính đúng hạn cho bạn"). One submission is added as `person`,
   * also beside photos of it: those may turn out to be other work, and the word would go with them. With `onTime` every
   * matching submission is counted on time. Work that came after the week closed counts again once a person says so.
   * Returns the matching submissions. Safe to repeat.
   */
  mark(m: { studentId: string; classId: string; isoWeek: string; assignmentId?: string; onTime?: boolean; by: string }): Submission[] {
    const matching = (): Submission[] =>
      (
        this.db
          .prepare("SELECT * FROM p_linglot_submissions WHERE student_id = ? AND class_id = ? AND for_week = ? ORDER BY received_at, rowid")
          .all(m.studentId, m.classId, m.isoWeek) as SubmissionRow[]
      )
        .map(this.read)
        .filter((s) => m.assignmentId === undefined || s.assignmentId === m.assignmentId);
    const before = matching();
    if (m.assignmentId === undefined ? before.length === 0 : !before.some(isToldOnly)) {
      this.record({
        studentId: m.studentId,
        classId: m.classId,
        isoWeek: m.isoWeek,
        ...(m.assignmentId === undefined ? {} : { assignmentId: m.assignmentId }),
        mediaIds: [],
        receivedAt: before[0]?.receivedAt ?? this.clock.now(),
        sourceMsgId: `${TOLD}${m.classId}:${m.isoWeek}:${m.studentId}:${m.assignmentId ?? ""}`,
        classifiedBy: "person",
        confidence: 1,
      });
    }
    for (const s of matching()) if (s.closed) this.db.prepare("UPDATE p_linglot_submissions SET classified_by = 'person', confidence = 1 WHERE id = ?").run(s.id);
    if (m.onTime) {
      for (const s of matching()) {
        if (s.onTimeBy === undefined) this.db.prepare("UPDATE p_linglot_submissions SET late = 0, on_time_by = ? WHERE id = ?").run(m.by, s.id);
      }
    }
    return matching();
  }

  /** Takes back a colleague's word that this was handed in; photos stay. False when there was none. */
  unmark(m: { studentId: string; assignmentId: string }): boolean {
    const told = (this.db.prepare("SELECT * FROM p_linglot_submissions WHERE student_id = ? AND assignment_id = ?").all(m.studentId, m.assignmentId) as SubmissionRow[]).map(this.read).filter(isToldOnly);
    for (const s of told) {
      this.db.prepare("DELETE FROM p_linglot_submissions WHERE id = ?").run(s.id);
      this.emit("submission.moved", { id: s.id, classId: s.classId, isoWeeks: [s.isoWeek] });
    }
    return told.length > 0;
  }

  /**
   * Gives the student until `dueAt` for one assignment (the latest extension counts). Submissions of that assignment
   * already recorded are looked at again: those the extension now covers are no longer late and count again.
   */
  extend(studentId: string, assignmentId: string, dueAt: Date, by: string): void {
    this.db
      .prepare(
        "INSERT INTO p_linglot_extensions (student_id, assignment_id, due_at, given_by, given_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (student_id, assignment_id) DO UPDATE SET due_at = excluded.due_at, given_by = excluded.given_by, given_at = excluded.given_at",
      )
      .run(studentId, assignmentId, dueAt.toISOString(), by, this.clock.now().toISOString());
    const rows = this.db.prepare("SELECT * FROM p_linglot_submissions WHERE student_id = ? AND assignment_id = ? AND late = 1").all(studentId, assignmentId) as SubmissionRow[];
    for (const s of rows.map(this.read)) {
      if (!after(s.receivedAt, dueAt)) this.db.prepare("UPDATE p_linglot_submissions SET late = 0 WHERE id = ?").run(s.id);
    }
  }

  /** The extension the student has for an assignment, if any. */
  extensionOf(studentId: string, assignmentId: string): { dueAt: Date; by: string } | undefined {
    const r = this.db.prepare("SELECT due_at, given_by FROM p_linglot_extensions WHERE student_id = ? AND assignment_id = ?").get(studentId, assignmentId) as
      | { due_at: string; given_by: string }
      | undefined;
    return r ? { dueAt: new Date(r.due_at), by: r.given_by } : undefined;
  }

  /** The assignments a student still has more time for at `t`, with their weeks. */
  runningExtensions(studentId: string, t: Date): { assignmentId: string; isoWeek: string }[] {
    return this.db
      .prepare("SELECT e.assignment_id AS assignmentId, a.iso_week AS isoWeek FROM p_linglot_extensions e JOIN p_linglot_assignments a ON a.id = e.assignment_id WHERE e.student_id = ? AND e.due_at > ? ORDER BY a.iso_week")
      .all(studentId, new Date(t.getTime() - MINUTE).toISOString()) as { assignmentId: string; isoWeek: string }[];
  }

  private dueOf(assignmentId: string | undefined): Date | undefined {
    if (assignmentId === undefined) return undefined;
    const a = this.db.prepare("SELECT due_at FROM p_linglot_assignments WHERE id = ?").get(assignmentId) as { due_at: string } | undefined;
    return a ? new Date(a.due_at) : undefined;
  }

  /** Received in time of an extension the GV or TA gave the student for this assignment. */
  private covered(studentId: string, assignmentId: string | undefined, receivedAt: Date): boolean {
    const ext = assignmentId === undefined ? undefined : this.extensionOf(studentId, assignmentId);
    return ext !== undefined && !after(receivedAt, ext.dueAt);
  }

  private isLate(s: Pick<NewSubmission, "studentId" | "classId" | "isoWeek" | "assignmentId" | "receivedAt">): boolean {
    if (this.covered(s.studentId, s.assignmentId, s.receivedAt)) return false;
    let due = saturdayDeadlineOf(s.isoWeek, this.times(s.classId));
    const own = this.dueOf(s.assignmentId);
    if (own && own.getTime() > due.getTime()) due = own;
    return after(s.receivedAt, due);
  }

  /**
   * Received after the week closed (the week of the assignment's own due day when that is later), with no extension and no
   * word of a GV or TA that counts it.
   */
  private isClosed(r: SubmissionRow): boolean {
    if (r.late !== 1 || r.on_time_by !== null || r.classified_by === "person") return false;
    const receivedAt = new Date(r.received_at);
    const own = this.dueOf(r.assignment_id ?? undefined);
    const dueWeek = own === undefined ? r.for_week : isoWeekVn(own);
    if (receivedAt.getTime() < weekClosesAt(dueWeek > r.for_week ? dueWeek : r.for_week, this.times(r.class_id)).getTime()) return false;
    return !this.covered(r.student_id, r.assignment_id ?? undefined, receivedAt);
  }
}

// --- what is missing ---------------------------------------------------------------------------------------------------------

/** Done on a site, where Vinh sees nothing arrive: TAK12, and "bài trên web" (Shadowing and the written summary, BS-1 §14). He asks, and takes the child's word. */
export const SITE_KINDS: readonly AssignmentKind[] = ["k12", "shadowing", "summary"];
/** The site a kind of work has its results on. */
export const siteOf = (kind: AssignmentKind): ImportSource => (kind === "k12" ? "k12" : "web");

/**
 * When the site's own list told of a child's work of this kind, with a result or without one; undefined for a child it said nothing of. A page of
 * the web shows one kind, Shadowing or writing, and says nothing of the other.
 */
export function toldBySite(p: Pick<LinglotServices, "imports" | "scores" | "weeks">, classId: string, week: string, kind: AssignmentKind): (studentId: string) => Date | undefined {
  const list = p.imports.of(classId, week, siteOf(kind));
  if (list === undefined) return () => undefined;
  const results = p.scores.forWeek(classId, week).filter((s) => s.kind === kind && s.source === "import");
  if (list.none !== undefined) {
    const told = new Set([...(list.none[kind] ?? []), ...results.map((s) => s.studentId)]);
    return (id) => (told.has(id) ? list.at : undefined);
  }
  // A list from before that was kept says only whether the whole class was on it; where the class had both kinds that week, it was of the one it gave marks of.
  const both = p.weeks.assignments(classId, week).some((a) => a.kind !== kind && SITE_KINDS.includes(a.kind) && siteOf(a.kind) === siteOf(kind));
  return () => (list.complete && (!both || results.length > 0) ? list.at : undefined);
}

/** The three books a child photographs; one is easily taken for another. */
export const BOOK_KINDS: readonly AssignmentKind[] = ["notebook", "workbook_fix", "writing_fix"];

/** A piece of work with nothing received for it. `dueAt` is the student's extension when they have one. */
export type MissingItem = { assignment: Assignment; dueAt: Date; extended: boolean };

/** One student's work without a result: `items` nothing is known of, `claimed` the student says is done and no list has shown otherwise. */
export type Missing = { studentId: string; name: string; items: MissingItem[]; claimed: MissingItem[] };

/** A week counts as seen whole when he had the class's list, and read the student's group, by the end of its second day. */
const KNOWN_WITHIN_DAYS = 2;

type Eyes = Pick<LinglotServices, "students"> & { families: Pick<LinglotServices["families"], "readSince" | "readBack"> };

/** Since when what this class, or this student of it, sends reaches him: he had the class's list, and read the student's group. Undefined: always. */
export function seesSince(p: Eyes, classId: string, studentId?: string): Date | undefined {
  const since = [p.students.knownSince(classId), studentId === undefined ? undefined : p.families.readSince(studentId)].flatMap((d) => d?.getTime() ?? []);
  return since.length === 0 ? undefined : new Date(Math.max(...since));
}

/**
 * Whether he saw all that this class, or this student of it, handed in for that week. In the week he takes a class on or joins a family's
 * group, work may have come before he could see it: then he asks whether something is still to be handed in, tells nobody that it is
 * missing, and takes the student's word for it.
 */
export function sawWeek(p: Eyes, classId: string, week: string, studentId?: string): boolean {
  const since = seesSince(p, classId, studentId);
  return since === undefined || vnDay(since) < addDays(mondayOfIsoWeek(week), KNOWN_WITHIN_DAYS);
}

/**
 * The same for one kind of work, so that it can be said who has not handed it in: he read the student's group back to the lesson before that
 * week, and the Workbook and lesson notes come from a lesson he knows. "Vở chữa" due on a Monday may have come before it, for another week.
 */
export const sawWork = (p: Eyes, classId: string, week: string, studentId: string, kind: AssignmentKind): boolean =>
  sawWeek(p, classId, week, studentId) || ((kind === "workbook" || kind === "notebook") && p.families.readBack(studentId, week));

type MissingStores = Pick<LinglotServices, "weeks" | "students" | "submissions" | "scores" | "claims" | "imports" | "calendar">;

/**
 * Per active student of the class, the week's work that nothing was received for by `at`: no submission that counts, no
 * score. Only work due up to the day of `at`, so Saturday's is not missing on a Friday, and a lesson's notes not before that lesson is
 * over; `upcoming` takes the whole week.
 * Work that came after the week closed stays missing, unless the class counts it (`counts`). Students with nothing missing and nothing claimed are left out, and so is what was
 * due before a student joined the class. For a week he did not see whole (`sawWeek`), "missing" is only what he has not received.
 *
 * "Em nộp rồi", once written down (`homework.claim` decides which words are), moves the work to `claimed`; work on a site only until that
 * site's whole result list, sent after the claim, does not show it: then it is missing again.
 */
export function missingFor(p: MissingStores, classId: string, week: string, at: Date, o: { upcoming?: boolean; studentId?: string } = {}): Missing[] {
  const set = p.weeks.assignments(classId, week);
  if (set.length === 0) return [];
  const t = at.getTime();
  const today = vnDay(at);
  const all = p.submissions.forWeek(classId, week, { closed: true }).filter((s) => s.receivedAt.getTime() <= t);
  const scores = p.scores.forWeek(classId, week);
  const claims = p.claims.forWeek(classId, week).filter((c) => c.at.getTime() <= t);
  const sites = new Map(SITE_KINDS.map((k) => [k, toldBySite(p, classId, week, k)]));
  const listOf = (kind: AssignmentKind, studentId: string): Date | undefined => {
    const at = sites.get(kind)?.(studentId);
    return at !== undefined && at.getTime() <= t ? at : undefined;
  };
  const joined = new Map(p.students.joinedSince(classId, new Date(0)).map((s) => [s.id, vnDay(s.joinedAt)]));
  const lessonToCome = p.calendar.list(classId, atTime(today, "00:00"), atTime(addDays(today, 1), "00:00"), { status: ["planned", "held"] }).some((s) => s.endAt.getTime() > t);
  const out: Missing[] = [];
  for (const st of p.students.list(classId)) {
    if (o.studentId !== undefined && st.id !== o.studentId) continue;
    const items: MissingItem[] = [];
    const claimed: MissingItem[] = [];
    for (const a of set) {
      const ext = p.submissions.extensionOf(st.id, a.id);
      const item: MissingItem = { assignment: a, dueAt: ext?.dueAt ?? a.dueAt, extended: ext !== undefined };
      if (o.upcoming !== true && (vnDay(item.dueAt) > today || (lessonToCome && a.kind === "notebook" && vnDay(a.dueAt) === today))) continue;
      if (vnDay(item.dueAt) < (joined.get(st.id) ?? "")) continue;
      const mine = all.filter((s) => s.studentId === st.id && s.assignmentId === a.id);
      if (mine.some((s) => s.counts)) continue;
      // The mark Vinh gave work that came too late does not make it done; a person's mark does.
      const scored = scores.some(
        (s) =>
          s.studentId === st.id && !onlyLacks(s) && (s.assignmentId === a.id || (s.assignmentId === undefined && s.kind === a.kind)) &&
          (mine.length === 0 || (s.source !== "bot" && s.source !== "screenshot")),
      );
      if (scored) continue;
      const site = SITE_KINDS.includes(a.kind);
      const said = claims.filter((c) => c.studentId === st.id && c.kind === a.kind && c.day === vnDay(a.dueAt)).at(-1);
      const list = said !== undefined && site ? listOf(a.kind, st.id) : undefined;
      (said !== undefined && (list === undefined || list.getTime() <= said.at.getTime()) ? claimed : items).push(item);
    }
    const byDue = (x: MissingItem, y: MissingItem): number => x.dueAt.getTime() - y.dueAt.getTime();
    if (items.length + claimed.length > 0) out.push({ studentId: st.id, name: st.name, items: items.sort(byDue), claimed: claimed.sort(byDue) });
  }
  return out;
}
