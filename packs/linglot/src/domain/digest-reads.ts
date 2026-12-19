import type { Db } from "@linglot/core";

/**
 * A TAK12 or shadowing result screenshot scores-capture could not read (blurred, the download or the AI failed, the bot
 * stopped while reading): no score was recorded, so the GV checks it. `reason` is the read's outcome ("unreadable",
 * "ai-failed", "download-failed", "no-images", "interrupted").
 */
export type UnreadScreenshot = { submissionId: string; studentId: string; kind: "k12" | "shadowing"; receivedAt: Date; reason: string };

/**
 * Where a class's weekly stats of a week stand (weekly-stats): posted by the bot, posted by a staff member themselves,
 * waiting for an approval, a trial-mode draft nobody was asked about, or skipped (not approved by the deadline).
 */
export type StatsState = "posted" | "by-person" | "waiting" | "draft" | "skipped";

/** Family messages of a class still waiting for a person: asked and not answered yet, and questions passed on (#H) without an answer. */
export type FamiliesWaiting = { classId: string; waiting: number; openCases: number };

/** A step whose window closed before the bot ran it, from one feature's step ledger. */
export type SkippedStep = { feature: string; step: string; classId?: string; key: string; dueAt: Date };

const STEP_TABLE = /^f_([a-z0-9_]+)_steps$/;
const CLASS_KEY = /^(?:[ABC][12]\.\d+|IE\d+)$/;
/** A session id, `<classId>-<date>-<hhmm>`: the key of the steps that belong to one lesson. */
const SESSION_KEY = /^((?:[ABC][12]\.\d+|IE\d+))-\d{4}-\d{2}-\d{2}-\d{4}$/;

/** The class a step key names: its second part is a class id (`deadline:B1.7:2026-W51`) or a session id (`link-nudge:B2.2-2026-12-20-2000`). */
function classOfKey(second: string | undefined): string | undefined {
  if (second === undefined) return undefined;
  if (CLASS_KEY.test(second)) return second;
  return SESSION_KEY.exec(second)?.[1];
}

/**
 * What the morning message reads from other features' tables, read-only (SELECT only). A table that does not exist
 * (the feature is not loaded) answers with nothing instead of failing the whole message.
 */
export class DigestReads {
  private readonly db: Db;

  constructor(o: { db: Db }) {
    this.db = o.db;
  }

  /** Steps of every feature's ledger (`f_<feature>_steps`) whose window closed before they ran, with the window opening at or after `d`. */
  skippedSince(d: Date): SkippedStep[] {
    const tables = (this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name GLOB 'f_*_steps' ORDER BY name").all() as { name: string }[]).map((r) => r.name);
    const out: SkippedStep[] = [];
    for (const table of tables) {
      const m = STEP_TABLE.exec(table);
      if (!m) continue;
      const feature = (m[1] as string).replace(/_/g, "-");
      const rows = this.db.prepare(`SELECT "key", due_at FROM ${table} WHERE state = 'skipped' AND due_at >= ?`).all(d.toISOString()) as { key: string; due_at: string }[];
      for (const r of rows) {
        const parts = r.key.split(":");
        const classId = classOfKey(parts[1]);
        out.push({ feature, step: parts[0] as string, ...(classId !== undefined ? { classId } : {}), key: r.key, dueAt: new Date(r.due_at) });
      }
    }
    return out.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime() || a.key.localeCompare(b.key));
  }

  /** The weeks whose plan waits for the GV's approval: status `drafting` with the approval still open. */
  plansWaiting(): { classId: string; isoWeek: string; startDate: string }[] {
    try {
      return (
        this.db
          .prepare(
            `SELECT w.class_id, w.iso_week, w.start_date FROM p_linglot_weeks w
             JOIN f_weekly_plan_rounds r ON r.class_id = w.class_id AND r.iso_week = w.iso_week
             JOIN asks a ON a.id = r.ask_id
             WHERE w.status = 'drafting' AND a.state = 'open' ORDER BY w.class_id, w.iso_week`,
          )
          .all() as { class_id: string; iso_week: string; start_date: string }[]
      ).map((r) => ({ classId: r.class_id, isoWeek: r.iso_week, startDate: r.start_date }));
    } catch {
      return [];
    }
  }

  /** The meeting of the day `date` (yyyy-mm-dd) when it was called and nobody has entered its attendance yet; `drafts` also counts one called in shadow. */
  meetingAwaitingAttendance(date: string, o: { drafts: boolean }): boolean {
    try {
      const states = o.drafts ? ["called", "draft"] : ["called"];
      return this.db.prepare(`SELECT 1 FROM f_meetings_meetings WHERE id = ? AND state IN (${states.map(() => "?").join(",")})`).get(date, ...states) !== undefined;
    } catch {
      return false;
    }
  }

  /**
   * The result screenshots of a class's week (the week the work was for) that scores-capture could not read, for the GV's
   * lines in the Monday draft. One is left out once a score of that kind exists for the student (a later screenshot was
   * read, or a person entered it).
   */
  unreadScreenshots(classId: string, isoWeek: string): UnreadScreenshot[] {
    try {
      return (
        this.db
          .prepare(
            `SELECT r.submission_id, r.student_id, r.kind, r.received_at, r.outcome FROM f_scores_capture_reads r
             WHERE r.class_id = ? AND r.for_week = ? AND r.state = 'done' AND r.outcome NOT IN ('read', 'gone')
               AND NOT EXISTS (SELECT 1 FROM p_linglot_scores s WHERE s.class_id = r.class_id AND s.iso_week = r.for_week AND s.student_id = r.student_id AND s.kind = r.kind)
             ORDER BY r.received_at, r.submission_id`,
          )
          .all(classId, isoWeek) as { submission_id: string; student_id: string; kind: "k12" | "shadowing"; received_at: string; outcome: string }[]
      ).map((r) => ({ submissionId: r.submission_id, studentId: r.student_id, kind: r.kind, receivedAt: new Date(r.received_at), reason: r.outcome }));
    } catch {
      return [];
    }
  }

  /** The state of a class's weekly stats for `isoWeek` (the week the stats are about); undefined when none were made. */
  statsStateOf(classId: string, isoWeek: string): StatsState | undefined {
    try {
      if (this.db.prepare("SELECT 1 FROM f_weekly_stats_by_person WHERE class_id = ? AND iso_week = ?").get(classId, isoWeek) !== undefined) return "by-person";
      const r = this.db.prepare("SELECT status, asked_at FROM f_weekly_stats_rounds WHERE class_id = ? AND iso_week = ?").get(classId, isoWeek) as
        | { status: string; asked_at: string | null }
        | undefined;
      if (!r) return undefined;
      if (r.status === "posted") return "posted";
      if (r.status === "skipped") return "skipped";
      return r.asked_at === null ? "draft" : "waiting";
    } catch {
      return undefined;
    }
  }

  /** Per class, the family messages still waiting for a reply and the passed-on questions not answered yet (handoff). */
  familiesWaiting(): FamiliesWaiting[] {
    const counts = new Map<string, FamiliesWaiting>();
    const add = (sql: string, key: "waiting" | "openCases"): void => {
      try {
        for (const r of this.db.prepare(sql).all() as { class_id: string; n: number }[]) {
          const c = counts.get(r.class_id) ?? { classId: r.class_id, waiting: 0, openCases: 0 };
          c[key] = r.n;
          counts.set(r.class_id, c);
        }
      } catch {
        // The handoff feature is not loaded: nothing waits that it knows of.
      }
    };
    add("SELECT class_id, COUNT(*) AS n FROM f_handoff_waiting WHERE state = 'waiting' GROUP BY class_id", "waiting");
    add("SELECT class_id, COUNT(*) AS n FROM f_handoff_cases WHERE state = 'open' GROUP BY class_id", "openCases");
    return [...counts.values()].sort((a, b) => a.classId.localeCompare(b.classId));
  }

  /**
   * Family messages the parent-response watch handed to a person between `from` and `to` (nobody replied in time), counted
   * per class with the class's GV at that moment: facts for the morning message, never a judgement.
   */
  unansweredBetween(from: Date, to: Date): { classId: string; gvId?: string; count: number }[] {
    try {
      return (
        this.db
          .prepare(
            `SELECT class_id, gv_id, COUNT(*) AS n FROM f_handoff_waiting WHERE state = 'handed' AND closed_at >= ? AND closed_at < ?
             GROUP BY class_id, gv_id ORDER BY class_id, gv_id`,
          )
          .all(from.toISOString(), to.toISOString()) as { class_id: string; gv_id: string | null; n: number }[]
      ).map((r) => ({ classId: r.class_id, ...(r.gv_id === null ? {} : { gvId: r.gv_id }), count: r.n }));
    } catch {
      return [];
    }
  }
}
