import { randomUUID } from "node:crypto";
import { MEDIA_KEEP_DAYS, type Bi, type Clock, type Db } from "@linglot/core";
import { levelIn } from "./classes.js";
import type { LinglotEmit } from "./events.js";
import { normalizeLabel, roundTenth, scoreOf, type Graded, type Verdict } from "./scoring.js";

export type { Graded, Verdict } from "./scoring.js";

/** One graded page: its book page number (undefined when it could not be matched: "trang?"), the page file and its items. */
export type GradedPage = { page?: number; hash: string; path: string; items: Graded[] };

/**
 * draft: marked, not sent to the teachers yet. sent: the marked pages are in the class's teacher group and the mark is
 * recorded. returned: a teacher passed them on to the student. held: the teacher marks this work by hand. superseded: marked
 * again (a new photo, a fixed key).
 */
type GradingState = "draft" | "held" | "sent" | "returned" | "superseded";

/** The bot's grading of one submission with the given key versions (ids of `AnswerKey` rows). */
export type Grading = {
  id: string;
  submissionId: string;
  studentId: string;
  classId: string;
  isoWeek: string;
  level?: string;
  state: GradingState;
  pages: GradedPage[];
  keyVersions: string[];
  /** The work came after its deadline (F-2: late work is graded too, and shown as late). */
  late: boolean;
  /** The bot's first score; agreement is measured against it. Absent when the bot could grade no item. */
  botScore?: number;
  /**
   * The score now: the GV's own score when given, else computed from the items. Absent while no item is graded (every
   * item unsure or excluded): nobody is told a score then.
   */
  score?: number;
  scoreOverride?: number;
  /** Items still unsure. */
  unsure: number;
  comment: Bi;
  commentBy?: string;
  /** When the marked pages went to the teacher group (the last time, when they were corrected). */
  sentAt?: Date;
  returnedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
};

export type NewGrading = {
  submissionId: string;
  studentId: string;
  classId: string;
  isoWeek: string;
  pages: GradedPage[];
  /** Must be the score of the pages' items (`scoreOf`, undefined when none is graded); a different number is refused. */
  score: number | undefined;
  comment: Bi;
  keyVersions: string[];
  /** The submission was late (F-2). */
  late?: boolean;
};

/** The teacher marks one item right or wrong, or leaves it out of the score, optionally with the answer to show beside it. `page` picks the book page when two pages share a label. */
export type ItemCorrection = { kind: "item"; page?: number; exercise: string; item: string; verdict: "right" | "wrong" | "excluded"; key?: string };
/** The GV's own score for the submission (0–10). */
type ScoreOverride = { kind: "score"; score: number };
/** The GV's own words for the comment. */
type CommentChange = { kind: "comment"; comment: Bi };
export type Correction = ItemCorrection | ScoreOverride | CommentChange;

/**
 * Where a GV's decision differs from the bot's. `kind: "item"`: the bot's and the GV's verdicts of one item; `kind:
 * "score"`: the GV gave a score of their own. `scoreDelta` is the grading's score after that decision minus the bot's
 * first score; absent when either has no score (no item graded).
 */
export type Disagreement = {
  gradingId: string;
  classId: string;
  level?: string;
  kind: "item" | "score";
  pageIndex: number;
  exercise: string;
  item: string;
  botVerdict?: Verdict;
  gvVerdict?: Verdict;
  scoreDelta?: number;
  by: string;
  at: Date;
};

type GradingRow = {
  id: string;
  submission_id: string;
  student_id: string;
  class_id: string;
  iso_week: string;
  level: string | null;
  state: string;
  pages_json: string;
  key_versions_json: string;
  late: number;
  bot_score: number | null;
  score: number | null;
  score_override: number | null;
  comment_json: string;
  comment_by: string | null;
  approved_at: string | null;
  returned_at: string | null;
  created_at: string;
  updated_at: string;
};

type DisagreementRow = {
  grading_id: string;
  class_id: string;
  level: string | null;
  kind: string;
  page_index: number;
  exercise: string;
  item: string;
  bot_verdict: string | null;
  gv_verdict: string | null;
  score_delta: number | null;
  by: string;
  at: string;
};

const unsureOf = (pages: readonly GradedPage[]): number => pages.reduce((n, p) => n + p.items.filter((i) => i.verdict === "unsure").length, 0);
const itemsOf = (pages: readonly GradedPage[]): Graded[] => pages.flatMap((p) => p.items);
const versionsKey = (v: readonly string[]): string => JSON.stringify([...new Set(v)].sort());

function toGrading(r: GradingRow): Grading {
  const pages = JSON.parse(r.pages_json) as GradedPage[];
  const g: Grading = {
    id: r.id,
    submissionId: r.submission_id,
    studentId: r.student_id,
    classId: r.class_id,
    isoWeek: r.iso_week,
    // Work approved before marked pages went straight to the teacher group counts as sent.
    state: (r.state === "approved" ? "sent" : r.state) as GradingState,
    pages,
    keyVersions: JSON.parse(r.key_versions_json) as string[],
    late: r.late === 1,
    unsure: unsureOf(pages),
    comment: JSON.parse(r.comment_json) as Bi,
    createdAt: new Date(r.created_at),
    updatedAt: new Date(r.updated_at),
  };
  if (r.level !== null) g.level = r.level;
  if (r.bot_score !== null) g.botScore = r.bot_score;
  if (r.score !== null) g.score = r.score;
  if (r.score_override !== null) g.scoreOverride = r.score_override;
  if (r.comment_by !== null) g.commentBy = r.comment_by;
  if (r.approved_at !== null) g.sentAt = new Date(r.approved_at);
  if (r.returned_at !== null) g.returnedAt = new Date(r.returned_at);
  return g;
}

function toDisagreement(r: DisagreementRow): Disagreement {
  const d: Disagreement = {
    gradingId: r.grading_id,
    classId: r.class_id,
    kind: r.kind as Disagreement["kind"],
    pageIndex: r.page_index,
    exercise: r.exercise,
    item: r.item,
    by: r.by,
    at: new Date(r.at),
  };
  if (r.level !== null) d.level = r.level;
  if (r.score_delta !== null) d.scoreDelta = r.score_delta;
  if (r.bot_verdict !== null) d.botVerdict = r.bot_verdict as Verdict;
  if (r.gv_verdict !== null) d.gvVerdict = r.gv_verdict as Verdict;
  return d;
}

/** A score minus the bot's first score; undefined when either is absent (no item graded). */
const deltaOf = (score: number | undefined, bot: number | undefined): number | undefined => (score === undefined || bot === undefined ? undefined : score - bot);

/** Refuses a score that is not a number from 0 to 10 with at most two decimals. */
function checkScore(x: number): void {
  if (!Number.isFinite(x) || x < 0 || x > 10 || Math.abs(x * 100 - Math.round(x * 100)) > 1e-9) throw new RangeError(`Invalid score ${x}`);
}

/**
 * Gradings and where a teacher's decision differs from the bot's (pack tables `p_linglot_gradings`,
 * `p_linglot_disagreements`). Vinh sends marked work to the teachers only; it counts as returned once a teacher passed it on.
 */
export class GradingStore {
  private readonly db: Db;
  private readonly clock: Pick<Clock, "now">;
  private readonly emit: LinglotEmit;

  constructor(o: { db: Db; clock: Pick<Clock, "now">; emit: LinglotEmit }) {
    this.db = o.db;
    this.clock = o.clock;
    this.emit = o.emit;
  }

  get(gradingId: string): Grading | undefined {
    const r = this.db.prepare("SELECT * FROM p_linglot_gradings WHERE id = ?").get(gradingId) as GradingRow | undefined;
    return r ? toGrading(r) : undefined;
  }

  /** The submission's current grading (the latest one not superseded). */
  forSubmission(submissionId: string): Grading | undefined {
    const r = this.db
      .prepare("SELECT * FROM p_linglot_gradings WHERE submission_id = ? AND state <> 'superseded' ORDER BY created_at DESC, rowid DESC LIMIT 1")
      .get(submissionId) as GradingRow | undefined;
    return r ? toGrading(r) : undefined;
  }

  /**
   * Stores the bot's grading and emits `grading.drafted`. The same submission with the same key versions returns the grading
   * already made (a restart grades once). With other key versions (a key was fixed), the submission's earlier grading is
   * superseded; one already returned to the student is kept as it was.
   */
  draft(n: NewGrading): Grading {
    const versions = versionsKey(n.keyVersions);
    const existing = this.db
      .prepare("SELECT * FROM p_linglot_gradings WHERE submission_id = ? AND state <> 'superseded' AND key_versions_json = ? LIMIT 1")
      .get(n.submissionId, versions) as GradingRow | undefined;
    if (existing) return toGrading(existing);
    const computed = scoreOf(itemsOf(n.pages)).score;
    if (n.score !== computed) throw new RangeError(`Score ${n.score} is not the items' score ${computed}`);
    const id = randomUUID();
    const at = this.clock.now().toISOString();
    this.db.transaction(() => {
      this.db.prepare("UPDATE p_linglot_gradings SET state = 'superseded', updated_at = ? WHERE submission_id = ? AND state IN ('draft', 'sent', 'approved')").run(at, n.submissionId);
      this.db
        .prepare(
          `INSERT INTO p_linglot_gradings (id, submission_id, student_id, class_id, iso_week, level, batch_id, state, pages_json, key_versions_json,
             late, bot_score, score, comment_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, '', 'draft', ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, n.submissionId, n.studentId, n.classId, n.isoWeek, levelIn(this.db, n.classId) ?? null, JSON.stringify(n.pages), versions, n.late === true ? 1 : 0, computed ?? null, computed ?? null, JSON.stringify(n.comment), at, at);
    })();
    const g = this.mustGet(id);
    this.emit("grading.drafted", { gradingId: id, submissionId: n.submissionId, studentId: n.studentId, classId: n.classId, isoWeek: n.isoWeek });
    return g;
  }

  /**
   * A GV's correction: an item's verdict (recorded as a disagreement when it differs from the bot's, removed when set back),
   * a score of their own (recorded too), or the comment. What they say of an item he was not sure of settles it, also when it is
   * what he counted. Emits `grading.corrected`; a correction that changes nothing returns the grading as it is. A superseded
   * grading cannot be corrected.
   */
  correct(gradingId: string, c: Correction, by: string): Grading {
    const g = this.mustGet(gradingId);
    if (g.state === "superseded") throw new RangeError(`Grading ${gradingId} was replaced by a newer grading`);
    const at = this.clock.now().toISOString();
    const changed = this.db.transaction((): boolean => {
      if (c.kind === "comment") {
        if (c.comment.vi === g.comment.vi && c.comment.en === g.comment.en) return false;
        this.db.prepare("UPDATE p_linglot_gradings SET comment_json = ?, comment_by = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(c.comment), by, at, gradingId);
        return true;
      }
      if (c.kind === "score") {
        checkScore(c.score);
        const own = roundTenth(c.score);
        if (g.scoreOverride === own) return false;
        this.db.prepare("UPDATE p_linglot_gradings SET score_override = ?, score = ?, updated_at = ? WHERE id = ?").run(own, own, at, gradingId);
        this.upsertDisagreement(g, { kind: "score", pageIndex: 0, exercise: "", item: "", scoreDelta: deltaOf(own, g.botScore), by, at });
        return true;
      }
      const { pageIndex, itemIndex } = this.locate(g, c);
      const page = g.pages[pageIndex] as GradedPage;
      const cur = page.items[itemIndex] as Graded;
      const key = c.key?.trim();
      if (cur.verdict === c.verdict && cur.doubt !== true && (key === undefined || key === "" || key === cur.key)) return false;
      const bot = cur.bot ?? cur.verdict;
      const next: Graded = { ...cur, verdict: c.verdict, by, bot };
      if (key !== undefined && key !== "") next.key = key;
      delete next.doubt;
      delete next.unclear;
      delete next.fix;
      const pages = g.pages.map((p, pi) => (pi !== pageIndex ? p : { ...p, items: p.items.map((it, ii) => (ii === itemIndex ? next : it)) }));
      const score = g.scoreOverride ?? scoreOf(itemsOf(pages)).score;
      this.db.prepare("UPDATE p_linglot_gradings SET pages_json = ?, score = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(pages), score ?? null, at, gradingId);
      if (c.verdict === bot) {
        this.db
          .prepare("DELETE FROM p_linglot_disagreements WHERE grading_id = ? AND kind = 'item' AND page_index = ? AND exercise = ? AND item = ?")
          .run(gradingId, pageIndex, cur.exercise, cur.item);
      } else {
        this.upsertDisagreement(g, { kind: "item", pageIndex, exercise: cur.exercise, item: cur.item, botVerdict: bot, gvVerdict: c.verdict, scoreDelta: deltaOf(score, g.botScore), by, at });
      }
      return true;
    })();
    if (!changed) return g;
    this.emit("grading.corrected", { gradingId, classId: g.classId, isoWeek: g.isoWeek, studentId: g.studentId, kind: c.kind, by });
    return this.mustGet(gradingId);
  }

  /**
   * The teacher marks this work by hand (`grading.hold`); their own score comes through `scores.enter`. Work already returned
   * cannot be held; holding a held grading changes nothing.
   */
  hold(gradingId: string): Grading {
    const g = this.mustGet(gradingId);
    if (g.state === "held") return g;
    if (g.state !== "draft" && g.state !== "sent") throw new RangeError(`Grading ${gradingId} is ${g.state}; it cannot be held`);
    this.db.prepare("UPDATE p_linglot_gradings SET state = 'held', updated_at = ? WHERE id = ?").run(this.clock.now().toISOString(), gradingId);
    return this.mustGet(gradingId);
  }

  /**
   * Drops a grading so the work is marked again (the student answered or sent a new photo, a teacher asks for it): it is
   * superseded and the next grading of its submission is a new draft. A superseded one changes nothing.
   */
  discard(gradingId: string): Grading {
    const g = this.mustGet(gradingId);
    if (g.state === "superseded") return g;
    this.db.prepare("UPDATE p_linglot_gradings SET state = 'superseded', updated_at = ? WHERE id = ?").run(this.clock.now().toISOString(), gradingId);
    return this.mustGet(gradingId);
  }

  /** A student's gradings in a class that are not superseded, newest first. */
  ofStudent(classId: string, studentId: string): Grading[] {
    const rows = this.db
      .prepare("SELECT * FROM p_linglot_gradings WHERE class_id = ? AND student_id = ? AND state <> 'superseded' ORDER BY created_at DESC, rowid DESC")
      .all(classId, studentId) as GradingRow[];
    return rows.map(toGrading);
  }

  /** The old marking (superseded) of work a teacher had marked again that is not done yet: neither it nor an older piece stands in for the new one. */
  markedAgain(of: { submissionId: string } | { classId: string; studentId: string }): Grading | undefined {
    const [where, args] = "submissionId" in of ? ["q.submission_id = ?", [of.submissionId]] : ["q.class_id = ? AND q.student_id = ?", [of.classId, of.studentId]];
    const row = this.db
      .prepare(`SELECT g.* FROM f_grading_queue q JOIN p_linglot_gradings g ON g.id = q.grading_id WHERE ${where} AND q.state IN ('pending', 'waiting') AND g.state = 'superseded' ORDER BY g.created_at DESC LIMIT 1`)
      .get(...args) as GradingRow | undefined;
    return row ? toGrading(row) : undefined;
  }

  /**
   * The Workbooks (submission ids, newest first) whose photos are here and which nobody marked: read back from before he was in the
   * student's group, sent after the week closed, left to the teacher's hand, or given up. Not one that waits for a key, nor what came
   * beside a marked piece of the same homework.
   */
  unmarked(classId: string, of: { studentId: string } | { isoWeek: string }): string[] {
    const [column, value] = "studentId" in of ? ["student_id", of.studentId] : ["for_week", of.isoWeek];
    const rows = this.db
      .prepare(
        `SELECT s.id FROM p_linglot_submissions s JOIN p_linglot_assignments a ON a.id = s.assignment_id
         WHERE s.class_id = ? AND s.${column} = ? AND a.kind = 'workbook' AND s.media_json <> '[]' AND s.received_at > ?
         AND NOT EXISTS (
           SELECT 1 FROM p_linglot_submissions o LEFT JOIN p_linglot_gradings g ON g.submission_id = o.id LEFT JOIN f_grading_queue q ON q.submission_id = o.id
           WHERE o.student_id = s.student_id AND o.assignment_id = s.assignment_id
           AND (g.id IS NOT NULL OR q.state = 'waiting' OR q.reason IN ('after-marked', 'merged', 'duplicate')))
         ORDER BY s.received_at DESC, s.rowid DESC`,
      )
      .all(classId, value, new Date(this.clock.now().getTime() - MEDIA_KEEP_DAYS * 86_400_000).toISOString()) as { id: string }[];
    return rows.map((r) => r.id);
  }

  /** Of the Workbooks of a week nobody marked, those he is at: asked for and in the queue. A try or two may fail, on a busy model; after the third it is the teachers'. */
  inHand(classId: string, isoWeek: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT q.submission_id AS id FROM f_grading_queue q JOIN p_linglot_submissions s ON s.id = q.submission_id
         WHERE q.class_id = ? AND s.for_week = ? AND q.state = 'pending' AND q.wanted_at IS NOT NULL AND q.attempts < 3`,
      )
      .all(classId, isoWeek) as { id: string }[];
    return rows.map((r) => r.id);
  }

  /** Marked work in the teacher group that no teacher has passed on yet (of one class, or of every class), oldest first. */
  waiting(classId?: string): Grading[] {
    const sql = "SELECT * FROM p_linglot_gradings WHERE state IN ('sent', 'approved')";
    const rows = (classId === undefined ? this.db.prepare(`${sql} ORDER BY approved_at, rowid`).all() : this.db.prepare(`${sql} AND class_id = ? ORDER BY approved_at, rowid`).all(classId)) as GradingRow[];
    return rows.map(toGrading);
  }

  /** The marked pages went to the teacher group (again, when they were corrected): `grading.sent`. The student hears nothing yet. */
  markSent(gradingId: string): Grading {
    const g = this.mustGet(gradingId);
    if (g.state === "superseded" || g.state === "held") throw new RangeError(`Grading ${gradingId} is ${g.state}, so it is not sent`);
    const at = this.clock.now();
    this.db.prepare("UPDATE p_linglot_gradings SET state = 'sent', approved_at = ?, returned_at = NULL, updated_at = ? WHERE id = ?").run(at.toISOString(), at.toISOString(), gradingId);
    this.emit("grading.sent", { gradingId, submissionId: g.submissionId, classId: g.classId, isoWeek: g.isoWeek, studentId: g.studentId, at });
    return this.mustGet(gradingId);
  }

  /** A teacher passed the marked pages on to the student: `grading.returned`, once. Refused for work that was not sent. */
  markReturned(gradingId: string, at: Date): Grading {
    const g = this.mustGet(gradingId);
    if (g.state === "returned") return g;
    if (g.state !== "sent") throw new RangeError(`Grading ${gradingId} was not sent to the teachers, so it cannot be returned`);
    this.db.prepare("UPDATE p_linglot_gradings SET state = 'returned', returned_at = ?, updated_at = ? WHERE id = ?").run(at.toISOString(), this.clock.now().toISOString(), gradingId);
    this.emit("grading.returned", { gradingId, classId: g.classId, isoWeek: g.isoWeek, studentId: g.studentId, at });
    return this.mustGet(gradingId);
  }

  /** The pages sent to the student did not arrive: they wait to be passed on, as before. */
  markNotReturned(gradingId: string): Grading {
    this.db.prepare("UPDATE p_linglot_gradings SET state = 'sent', returned_at = NULL, updated_at = ? WHERE id = ? AND state = 'returned'").run(this.clock.now().toISOString(), gradingId);
    return this.mustGet(gradingId);
  }

  /** True once a teacher passed the page on: only then may the family hear the mark. */
  isReturned(gradingId: string): boolean {
    return this.get(gradingId)?.state === "returned";
  }

  /** The GV's disagreements with the bot recorded from `since` on, optionally of one level, oldest first. */
  disagreements(o: { level?: string; since: Date }): Disagreement[] {
    const rows = (
      o.level === undefined
        ? this.db.prepare("SELECT * FROM p_linglot_disagreements WHERE at >= ? ORDER BY at, rowid").all(o.since.toISOString())
        : this.db.prepare("SELECT * FROM p_linglot_disagreements WHERE at >= ? AND level = ? ORDER BY at, rowid").all(o.since.toISOString(), o.level)
    ) as DisagreementRow[];
    return rows.map(toDisagreement);
  }

  /** The page and item a correction names; refused when none or several match. */
  private locate(g: Grading, c: ItemCorrection): { pageIndex: number; itemIndex: number } {
    const ex = normalizeLabel(c.exercise);
    const it = normalizeLabel(c.item);
    const hits: { pageIndex: number; itemIndex: number }[] = [];
    g.pages.forEach((p, pageIndex) => {
      if (c.page !== undefined && p.page !== c.page) return;
      p.items.forEach((i, itemIndex) => {
        if (normalizeLabel(i.exercise) === ex && normalizeLabel(i.item) === it) hits.push({ pageIndex, itemIndex });
      });
    });
    const [hit] = hits;
    if (hit === undefined) throw new RangeError(`Grading ${g.id} has no item ${c.exercise}/${c.item}`);
    if (hits.length > 1) throw new RangeError(`Item ${c.exercise}/${c.item} is on several pages; name the page`);
    return hit;
  }

  private upsertDisagreement(
    g: Grading,
    d: { kind: "item" | "score"; pageIndex: number; exercise: string; item: string; botVerdict?: Verdict; gvVerdict?: Verdict; scoreDelta: number | undefined; by: string; at: string },
  ): void {
    this.db
      .prepare(
        `INSERT INTO p_linglot_disagreements (grading_id, class_id, level, kind, page_index, exercise, item, bot_verdict, gv_verdict, score_delta, by, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (grading_id, kind, page_index, exercise, item) DO UPDATE SET gv_verdict = excluded.gv_verdict,
           score_delta = excluded.score_delta, by = excluded.by, at = excluded.at`,
      )
      .run(g.id, g.classId, g.level ?? null, d.kind, d.pageIndex, d.exercise, d.item, d.botVerdict ?? null, d.gvVerdict ?? null, d.scoreDelta ?? null, d.by, d.at);
  }

  private mustGet(gradingId: string): Grading {
    const g = this.get(gradingId);
    if (!g) throw new RangeError(`No grading ${gradingId}`);
    return g;
  }
}

