import type { Clock, FeatureDb, PlatformLog } from "@linglot/core";

/** What `claim` answers: run the step now, it already happened (or may have), its window closed, or it is not due yet. */
export type ClaimResult = "run" | "done" | "skipped" | "not-yet";

/** How a step that ran ended. */
export type StepOutcome = "done" | "by-person" | "failed";

/** Every state a row can hold: running while the step runs, interrupted when the bot stopped during it. */
type StepState = "running" | "interrupted" | "skipped" | StepOutcome;

const TABLE = /^f_[a-z0-9_]+_steps$/;

/**
 * The step table a feature creates in its `001_init` migration, for `StepLedger`. Paste the text this returns into
 * the migration as a string: a released migration must never change, so it may not call this at load time.
 */
export function STEPS_TABLE_SQL(table: string): string {
  if (!TABLE.test(table)) throw new Error(`Invalid steps table name "${table}", expected f_<feature>_steps`);
  return `CREATE TABLE ${table} (
  "key"    TEXT PRIMARY KEY,
  due_at   TEXT,
  until_at TEXT,
  state    TEXT NOT NULL,
  "by"     TEXT,
  note     TEXT,
  at       TEXT NOT NULL
);`;
}

type Row = { state: StepState };

/**
 * One row per step of a feature (`<feature>:<step>:<classId>:<sessionId|isoWeek>`), so a time-relative step runs at
 * most once whatever the restarts (Review Focus 1). `claim` inside the step's window inserts the row as `running` in
 * one statement, so two ticks cannot both run it; a window that closed before the step ran records it `skipped`
 * (`skippedSince`). A step still `running` from a bot that stopped is never run again: it may
 * have reached Zalo, and a loss is better than a duplicate. It becomes `interrupted` and is logged once.
 *
 * It takes the feature's guarded database (`ctx.db`), so it can only write the feature's own table, and the feature's
 * clock and log (`ctx.clock`, `ctx.log`).
 */
export class StepLedger {
  private readonly db: FeatureDb;
  private readonly table: string;
  private readonly log: Pick<PlatformLog, "warn">;
  private readonly clock: Pick<Clock, "now">;
  /** Steps this ledger (this run of the bot) claimed and has not finished. */
  private readonly mine = new Set<string>();

  constructor(db: FeatureDb, table: string, o: { clock: Pick<Clock, "now">; log: Pick<PlatformLog, "warn"> }) {
    if (!TABLE.test(table)) throw new Error(`Invalid steps table name "${table}", expected f_<feature>_steps`);
    this.db = db;
    this.table = table;
    this.log = o.log;
    this.clock = o.clock;
  }

  claim(key: string, o: { dueAt: Date; until: Date; now: Date }): ClaimResult {
    if (o.until.getTime() <= o.dueAt.getTime()) throw new Error(`The window of step "${key}" ends before it starts`);
    const row = this.row(key);
    if (row) return this.answer(key, row.state);
    if (o.now.getTime() < o.dueAt.getTime()) return "not-yet";
    const state: StepState = o.now.getTime() >= o.until.getTime() ? "skipped" : "running";
    const added = this.db
      .prepare(`INSERT INTO ${this.table} ("key", due_at, until_at, state, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`)
      .run(key, o.dueAt.toISOString(), o.until.toISOString(), state, o.now.toISOString()).changes;
    if (added === 0) return this.answer(key, (this.row(key) as Row).state);
    if (state === "skipped") return "skipped";
    this.mine.add(key);
    return "run";
  }

  /** Records how a step that ran ended. A failed step is not run again. */
  finish(key: string, outcome: StepOutcome, note?: string): void {
    this.mine.delete(key);
    this.db
      .prepare(`INSERT INTO ${this.table} ("key", state, note, at) VALUES (?, ?, ?, ?) ON CONFLICT ("key") DO UPDATE SET state = excluded.state, note = excluded.note, at = excluded.at`)
      .run(key, outcome, note ?? null, this.clock.now().toISOString());
  }

  /**
   * A step that ran but whose message missed its window in the queue (quiet hours, "dừng gửi", an outage): its send was
   * cancelled, so it is recorded `skipped` like a step the bot was off for.
   */
  markSkipped(key: string, note: string): void {
    this.mine.delete(key);
    this.db.prepare(`UPDATE ${this.table} SET state = 'skipped', note = ?, at = ? WHERE "key" = ?`).run(note, this.clock.now().toISOString(), key);
  }

  /** A person did the step (before the bot, or after its window closed): who and when; the bot then never runs it. */
  markByPerson(key: string, by: string, at: Date): void {
    this.mine.delete(key);
    this.db
      .prepare(
        `INSERT INTO ${this.table} ("key", state, "by", at) VALUES (?, 'by-person', ?, ?) ON CONFLICT ("key") DO UPDATE SET state = 'by-person', "by" = excluded."by", at = excluded.at WHERE state <> 'done'`,
      )
      .run(key, by, at.toISOString());
  }

  /** Steps whose window closed before they ran, with the window opening at or after `d`. */
  skippedSince(d: Date): { key: string; dueAt: Date }[] {
    const rows = this.db.prepare(`SELECT "key", due_at FROM ${this.table} WHERE state = 'skipped' AND due_at >= ? ORDER BY due_at, "key"`).all(d.toISOString()) as {
      key: string;
      due_at: string;
    }[];
    return rows.map((r) => ({ key: r.key, dueAt: new Date(r.due_at) }));
  }

  /** How a step stands; undefined while nobody has taken it up. */
  state(key: string): StepState | undefined {
    return this.row(key)?.state;
  }

  private row(key: string): Row | undefined {
    return this.db.prepare(`SELECT state FROM ${this.table} WHERE "key" = ?`).get(key) as Row | undefined;
  }

  private answer(key: string, state: StepState): ClaimResult {
    if (state === "skipped") return "skipped";
    if (state === "running" && !this.mine.has(key)) {
      this.db.prepare(`UPDATE ${this.table} SET state = 'interrupted', note = ?, at = ? WHERE "key" = ? AND state = 'running'`).run(
        "the bot stopped while this step ran; not run again",
        this.clock.now().toISOString(),
        key,
      );
      this.log.warn({ key }, "step left running by a bot that stopped; it is not run again");
    }
    return "done";
  }
}
