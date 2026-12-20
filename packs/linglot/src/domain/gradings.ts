import { randomUUID } from "node:crypto";
import type { Bi, Clock, Db } from "@linglot/core";
import { levelOf } from "./classes.js";
import type { LinglotEmit } from "./events.js";
import { normalizeLabel, scoreOf, type Graded, type Verdict } from "./scoring.js";

export type { Graded, Verdict } from "./scoring.js";

/** One graded page: its book page number (undefined when it could not be matched: "trang?"), the page file and its items. */
export type GradedPage = { page?: number; hash: string; path: string; items: Graded[] };

/** `held`: the GV took it out of the batch to grade by hand (their score comes through `scores.enter`); never returned. */
export type GradingState = "draft" | "held" | "approved" | "returned" | "superseded";

/** The bot's grading of one submission with the given key versions (ids of `AnswerKey` rows). */
export type Grading = {
  id: string;
  submissionId: string;
  studentId: string;
  classId: string;
  isoWeek: string;
  level?: string;
  batchId: string;
  state: GradingState;
  pages: GradedPage[];
  keyVersions: string[];
  /** The work came after its deadline (F-2: late work is graded too, and shown as late). */
  late: boolean;
  /** The bot's first score; agreement is measured against it. Absent when the bot could grade no item. */
  botScore?: number;
  /**
   * The score now: the GV's own score when given, else computed from the items. Absent while no item is graded (every
   * item unsure or excluded): such a grading has no score to return, and `approve` and `markReturned` refuse it.
   */
  score?: number;
  scoreOverride?: number;
  /** Items still unsure. */
  unsure: number;
  comment: Bi;
  commentBy?: string;
  approvedBy?: string;
  approvedAt?: Date;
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

/** The GV marks one item right or wrong, optionally with the answer to show beside it. `page` picks the book page when two pages share a label. */
export type ItemCorrection = { kind: "item"; page?: number; exercise: string; item: string; verdict: "right" | "wrong"; key?: string };
/** The GV's own score for the submission (0–10). */
export type ScoreOverride = { kind: "score"; score: number };
/** The GV's own words for the comment. */
export type CommentChange = { kind: "comment"; comment: Bi };
export type Correction = ItemCorrection | ScoreOverride | CommentChange;

export type BatchState = "open" | "approved";

/** A class's gradings of a week for the GV; those with unsure items first. A held grading stays listed but is never approved. */
export type Batch = {
  id: string;
  classId: string;
  isoWeek: string;
  state: BatchState;
  approvedBy?: string;
  approvedAt?: Date;
  gradings: Grading[];
  /** Unsure items across the batch's gradings. */
  unsure: number;
};

/**
 * `unsure`: items are still unsure and "ok hết" was not given. `ungraded`: these gradings would have no graded item even
 * after "ok hết" (nothing on the page could be read or counted); the GV marks an item or gives a score of their own first.
 */
export type ApproveResult =
  | { ok: true; batch: Batch }
  | { ok: false; reason: "unsure"; unsure: number }
  | { ok: false; reason: "ungraded"; gradingIds: string[] };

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
  batch_id: string;
  state: string;
  pages_json: string;
  key_versions_json: string;
  late: number;
  bot_score: number | null;
  score: number | null;
  score_override: number | null;
  comment_json: string;
  comment_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  returned_at: string | null;
  created_at: string;
  updated_at: string;
};

type BatchRow = { id: string; class_id: string; iso_week: string; state: string; approved_by: string | null; approved_at: string | null };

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
    batchId: r.batch_id,
    state: r.state as GradingState,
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
  if (r.approved_by !== null) g.approvedBy = r.approved_by;
  if (r.approved_at !== null) g.approvedAt = new Date(r.approved_at);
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
 * Gradings, the GV's batches and the GV's disagreements with the bot (pack tables `p_linglot_gradings`,
 * `p_linglot_grading_batches`, `p_linglot_disagreements`). A grading is only ever approved through its batch; nothing
 * returns to a student unless it was approved.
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
   * Stores the bot's grading in the class's open batch for the week and emits `grading.drafted`. The same submission with
   * the same key versions returns the grading already made (a restart grades once). With other key versions (a key was
   * fixed), the submission's earlier draft is superseded; an approved or returned grading is kept as it was.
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
      this.db.prepare("UPDATE p_linglot_gradings SET state = 'superseded', updated_at = ? WHERE submission_id = ? AND state = 'draft'").run(at, n.submissionId);
      const batch = this.batchOf(n.classId, n.isoWeek);
      this.db
        .prepare(
          `INSERT INTO p_linglot_gradings (id, submission_id, student_id, class_id, iso_week, level, batch_id, state, pages_json, key_versions_json,
             late, bot_score, score, comment_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, n.submissionId, n.studentId, n.classId, n.isoWeek, levelOf(n.classId) ?? null, batch.id, JSON.stringify(n.pages), versions, n.late === true ? 1 : 0, computed ?? null, computed ?? null, JSON.stringify(n.comment), at, at);
    })();
    const g = this.mustGet(id);
    this.emit("grading.drafted", { gradingId: id, submissionId: n.submissionId, studentId: n.studentId, classId: n.classId, isoWeek: n.isoWeek });
    return g;
  }

  /**
   * A GV's correction: an item's verdict (recorded as a disagreement when it differs from the bot's, removed when set back),
   * a score of their own (recorded too), or the comment. Emits `grading.corrected`; a correction that changes nothing
   * returns the grading as it is. A superseded grading cannot be corrected.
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
        if (g.scoreOverride === c.score) return false;
        this.db.prepare("UPDATE p_linglot_gradings SET score_override = ?, score = ?, updated_at = ? WHERE id = ?").run(c.score, c.score, at, gradingId);
        this.upsertDisagreement(g, { kind: "score", pageIndex: 0, exercise: "", item: "", scoreDelta: deltaOf(c.score, g.botScore), by, at });
        return true;
      }
      const { pageIndex, itemIndex } = this.locate(g, c);
      const page = g.pages[pageIndex] as GradedPage;
      const cur = page.items[itemIndex] as Graded;
      const key = c.key?.trim();
      if (cur.verdict === c.verdict && (key === undefined || key === "" || key === cur.key)) return false;
      const bot = cur.bot ?? cur.verdict;
      const next: Graded = { ...cur, verdict: c.verdict, by, bot };
      if (key !== undefined && key !== "") next.key = key;
      delete next.guess;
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
   * The GV grades this work by hand (`grading.hold`): a draft leaves the batch's approval and is never returned; the GV's
   * own score comes through `scores.enter`. Only a draft can be held; holding a held grading changes nothing.
   */
  hold(gradingId: string): Grading {
    const g = this.mustGet(gradingId);
    if (g.state === "held") return g;
    if (g.state !== "draft") throw new RangeError(`Grading ${gradingId} is ${g.state}; only a draft can be held`);
    this.db.prepare("UPDATE p_linglot_gradings SET state = 'held', updated_at = ? WHERE id = ? AND state = 'draft'").run(this.clock.now().toISOString(), gradingId);
    return this.mustGet(gradingId);
  }

  /**
   * Drops a draft so the work is graded again from the start (`grading.regrade`): the draft is superseded and the next
   * grading of its submission is a new draft. Only a draft; a superseded one changes nothing.
   */
  discard(gradingId: string): Grading {
    const g = this.mustGet(gradingId);
    if (g.state === "superseded") return g;
    if (g.state !== "draft") throw new RangeError(`Grading ${gradingId} is ${g.state}; only a draft can be graded again`);
    this.db.prepare("UPDATE p_linglot_gradings SET state = 'superseded', updated_at = ? WHERE id = ? AND state = 'draft'").run(this.clock.now().toISOString(), gradingId);
    return this.mustGet(gradingId);
  }

  /** A student's gradings in a class that are not superseded, newest first. */
  ofStudent(classId: string, studentId: string): Grading[] {
    const rows = this.db
      .prepare("SELECT * FROM p_linglot_gradings WHERE class_id = ? AND student_id = ? AND state <> 'superseded' ORDER BY created_at DESC, rowid DESC")
      .all(classId, studentId) as GradingRow[];
    return rows.map(toGrading);
  }

  /** The open batches (of one class, or of every class), oldest week first. */
  openBatches(classId?: string): Batch[] {
    const rows = (
      classId === undefined
        ? this.db.prepare("SELECT * FROM p_linglot_grading_batches WHERE state = 'open' ORDER BY iso_week, created_at, rowid").all()
        : this.db.prepare("SELECT * FROM p_linglot_grading_batches WHERE class_id = ? AND state = 'open' ORDER BY iso_week, created_at, rowid").all(classId)
    ) as BatchRow[];
    return rows.map((r) => this.toBatch(r));
  }

  /** The batches of a class's week, any state, oldest first. */
  batchesOf(classId: string, isoWeek: string): Batch[] {
    const rows = this.db.prepare("SELECT * FROM p_linglot_grading_batches WHERE class_id = ? AND iso_week = ? ORDER BY created_at, rowid").all(classId, isoWeek) as BatchRow[];
    return rows.map((r) => this.toBatch(r));
  }

  /** The class's open batch for the week, made when there is none (a week's late work after approval gets a new batch). */
  batchOf(classId: string, isoWeek: string): Batch {
    const open = this.db
      .prepare("SELECT * FROM p_linglot_grading_batches WHERE class_id = ? AND iso_week = ? AND state = 'open' ORDER BY created_at DESC, rowid DESC LIMIT 1")
      .get(classId, isoWeek) as BatchRow | undefined;
    if (open) return this.toBatch(open);
    const id = randomUUID();
    this.db.prepare("INSERT INTO p_linglot_grading_batches (id, class_id, iso_week, state, created_at) VALUES (?, ?, ?, 'open', ?)").run(id, classId, isoWeek, this.clock.now().toISOString());
    return this.mustBatch(id);
  }

  batch(batchId: string): Batch | undefined {
    const r = this.db.prepare("SELECT * FROM p_linglot_grading_batches WHERE id = ?").get(batchId) as BatchRow | undefined;
    return r ? this.toBatch(r) : undefined;
  }

  /**
   * The GV approves the batch: its draft gradings become approved and `batch.approved` is emitted. A batch with an unsure
   * item is refused unless `acceptUnsure` ("ok hết"): then each unsure item takes the bot's best reading (`guess`), and one
   * with no reading at all is left out of the score (never marked wrong). A grading that would still have no graded item
   * (and no score of the GV's own) refuses the whole batch with `ungraded`, even under "ok hết": a page nobody could read
   * is never approved with an invented 0. Approving an approved batch changes nothing.
   */
  approve(batchId: string, by: string, o: { acceptUnsure?: boolean } = {}): ApproveResult {
    const b = this.mustBatch(batchId);
    if (b.state === "approved") return { ok: true, batch: b };
    const drafts = b.gradings.filter((g) => g.state === "draft");
    const unsure = drafts.reduce((n, g) => n + g.unsure, 0);
    if (unsure > 0 && o.acceptUnsure !== true) return { ok: false, reason: "unsure", unsure };
    const resolved = drafts.map((g) => {
      const pages = g.pages.map((p) => ({
        ...p,
        items: p.items.map((it): Graded => {
          if (it.verdict !== "unsure") return it;
          const { guess, ...rest } = it;
          return { ...rest, verdict: guess ?? "excluded", by, bot: "unsure" };
        }),
      }));
      return { g, pages, score: g.scoreOverride ?? scoreOf(itemsOf(pages)).score };
    });
    const ungraded = resolved.filter((x) => x.score === undefined).map((x) => x.g.id);
    if (ungraded.length > 0) return { ok: false, reason: "ungraded", gradingIds: ungraded };
    const at = this.clock.now().toISOString();
    this.db.transaction(() => {
      for (const { g, pages, score } of resolved) {
        this.db
          .prepare("UPDATE p_linglot_gradings SET state = 'approved', pages_json = ?, score = ?, approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?")
          .run(JSON.stringify(pages), score, by, at, at, g.id);
      }
      this.db.prepare("UPDATE p_linglot_grading_batches SET state = 'approved', approved_by = ?, approved_at = ? WHERE id = ?").run(by, at, batchId);
    })();
    this.emit("batch.approved", { batchId, classId: b.classId, isoWeek: b.isoWeek, by });
    return { ok: true, batch: this.mustBatch(batchId) };
  }

  /**
   * Records that an approved grading reached the student and emits `grading.returned` once. Refused before approval and
   * for a grading with no score (held for the GV, never announced as 0).
   */
  markReturned(gradingId: string, at: Date): Grading {
    const g = this.mustGet(gradingId);
    if (g.state === "returned") return g;
    if (g.state !== "approved") throw new RangeError(`Grading ${gradingId} is not approved, so it cannot be returned`);
    if (g.score === undefined) throw new RangeError(`Grading ${gradingId} has no score (no item graded); the GV decides it first`);
    this.db.prepare("UPDATE p_linglot_gradings SET state = 'returned', returned_at = ?, updated_at = ? WHERE id = ?").run(at.toISOString(), this.clock.now().toISOString(), gradingId);
    this.emit("grading.returned", { gradingId, classId: g.classId, isoWeek: g.isoWeek, studentId: g.studentId, at });
    return this.mustGet(gradingId);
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

  private toBatch(r: BatchRow): Batch {
    const rows = this.db.prepare("SELECT * FROM p_linglot_gradings WHERE batch_id = ? AND state <> 'superseded' ORDER BY created_at, rowid").all(r.id) as GradingRow[];
    const gradings = rows.map(toGrading).sort((a, b) => Number(b.unsure > 0) - Number(a.unsure > 0));
    const batch: Batch = { id: r.id, classId: r.class_id, isoWeek: r.iso_week, state: r.state as BatchState, gradings, unsure: gradings.filter((g) => g.state !== "held").reduce((n, g) => n + g.unsure, 0) };
    if (r.approved_by !== null) batch.approvedBy = r.approved_by;
    if (r.approved_at !== null) batch.approvedAt = new Date(r.approved_at);
    return batch;
  }

  private mustGet(gradingId: string): Grading {
    const g = this.get(gradingId);
    if (!g) throw new RangeError(`No grading ${gradingId}`);
    return g;
  }

  private mustBatch(batchId: string): Batch {
    const b = this.batch(batchId);
    if (!b) throw new RangeError(`No grading batch ${batchId}`);
    return b;
  }
}

/** The student whose work the GV grades by hand in a class's week (Điều 7.4). Read only here; Phase 4's gv-rotation fills it. */
export class GvRotation {
  constructor(private readonly db: Db) {}

  studentOf(classId: string, isoWeek: string): string | undefined {
    const r = this.db.prepare("SELECT student_id FROM p_linglot_rotation WHERE class_id = ? AND iso_week = ?").get(classId, isoWeek) as { student_id: string } | undefined;
    return r?.student_id;
  }
}
