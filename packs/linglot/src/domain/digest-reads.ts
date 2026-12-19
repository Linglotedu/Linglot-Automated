import type { Db } from "@linglot/core";

/** A step whose window closed before the bot ran it, from one feature's step ledger. */
export type SkippedStep = { feature: string; step: string; classId?: string; key: string; dueAt: Date };

const STEP_TABLE = /^f_([a-z0-9_]+)_steps$/;
const CLASS_KEY = /^(?:[ABC][12]\.\d+|IE\d+)$/;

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
        const second = parts[1];
        out.push({ feature, step: parts[0] as string, ...(second !== undefined && CLASS_KEY.test(second) ? { classId: second } : {}), key: r.key, dueAt: new Date(r.due_at) });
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
}
