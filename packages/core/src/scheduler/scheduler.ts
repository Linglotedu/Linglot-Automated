import { Cron } from "croner";
import type { Db } from "../db/database.js";
import type { EventBus } from "../events/bus.js";
import type { CoreEvents } from "../events/types.js";
import type { FeatureCtx, JobDef, PlatformLog, SchedulePort, ScheduleSpec } from "../features/feature.js";
import { newCorrelationId, withCorrelation } from "../log/correlation.js";
import type { Clock } from "../time/clock.js";
import { vnParts } from "../time/vn-time.js";

type JobRow = {
  key: string;
  feature: string;
  jobId: string;
  classId: string | null;
  nextRunAt: Date | null;
  lastRunAt: Date | null;
  lastStatus: "running" | "done" | "error" | "skipped" | null;
  lastError: string | null;
  pausedReason: string | null;
  consecutiveFailures: number;
  /** False for a paused per-class row whose class is gone. */
  active: boolean;
};

type SchedulerDeps = {
  db: Db;
  clock: Clock;
  bus: Pick<EventBus<CoreEvents>, "emit">;
  log: PlatformLog;
  /** The loaded jobs (`PluginHost.report().jobs`). Read again on `regenerate`. */
  jobs: () => { feature: string; job: JobDef }[];
  /** The feature's context, handed to its jobs. */
  ctxOf: (feature: string) => FeatureCtx | undefined;
  /** The feature's effective settings, for the job's `schedule`. */
  settingsOf: (feature: string, classId?: string) => unknown;
  /** The pack's classes, for per-class jobs. */
  listClasses?: () => string[];
  /** How often to check for anything already due after a sleep or clock jump. Default 60 s. */
  resyncMs?: number;
};

const TIME_ZONE = "Asia/Ho_Chi_Minh";
const MINUTE = 60_000;
const TIMER_GRACE_MS = 30_000;
/** A run that starts later than this after its due time counts as late. */
const LATE_AFTER_MS = MINUTE;
const FAILURES_BEFORE_PAUSE = 3;
const TIMER_TRIES = 3;
const TIMER_RETRY_MS = 5 * MINUTE;
/** Upper bound on cron steps when looking for the latest missed occurrence. */
const MAX_OCCURRENCES = 20_000;
/** How often the resync tick looks for anything already due. */
const RESYNC_MS = 60_000;
/** A job that comes again within this time is a repeating tick: the next one does the work, so a skipped one is only logged. */
const REPEATS_WITHIN_MS = 12 * 60 * MINUTE;
/**
 * Within this time a run that a stop cut short is not taken up again either, so its start is not written down: some thirty such jobs run
 * every minute.
 */
const OFTEN_MS = 60 * MINUTE;

type Row = {
  key: string; feature: string; job_id: string; class_id: string | null; next_run_at: string | null; last_run_at: string | null;
  last_scheduled_for: string | null; last_status: JobRow["lastStatus"]; last_error: string | null; running_for: string | null;
  consecutive_failures: number; paused_reason: string | null; active: number;
};
type TimerRow = { key: string; at: string; handler_id: string; payload_json: string; attempts: number };

const jobKey = (feature: string, jobId: string, classId?: string): string => (classId === undefined ? `${feature}:${jobId}` : `${feature}:${jobId}:${classId}`);
const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);
const date = (s: string | null): Date | null => (s ? new Date(s) : null);
/** "HH:mm dd/MM" on the Vietnam clock. */
function vnStamp(d: Date): string {
  const p = vnParts(d);
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${two(p.hh)}:${two(p.mm)} ${two(p.d)}/${two(p.m)}`;
}
const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The first instant after `from` that `spec` names, or null when there is none. Cron is read in Vietnam time. */
function nextOf(spec: ScheduleSpec, from: Date, lastScheduledFor: Date | null): Date | null {
  if ("at" in spec) return lastScheduledFor === null || lastScheduledFor.getTime() < spec.at.getTime() ? spec.at : null;
  return nextCron(spec.cron, from);
}

const crons = new Map<string, Cron>();

/** The next time a cron pattern names after `from`. Every minute and every N minutes are counted, not searched: they are nearly all of the runs. */
function nextCron(pattern: string, from: Date): Date | null {
  const m = /^\*(?:\/(\d+))? \* \* \* \*$/.exec(pattern);
  const every = m ? Number(m[1] ?? 1) : 0;
  // Vietnam is a whole number of hours from UTC, so minutes are the same on both clocks.
  if (every > 0 && 60 % every === 0) return new Date((Math.floor(from.getTime() / (every * MINUTE)) + 1) * every * MINUTE);
  let cron = crons.get(pattern);
  if (!cron) crons.set(pattern, (cron = new Cron(pattern, { timezone: TIME_ZONE, paused: true })));
  return cron.nextRun(from);
}

/**
 * Cancel handles by key. A timer may fire inside `setTimer` (already due) before the handle comes back, so each arming
 * carries a token: the callback removes only its own handle, and a handle for a timer that already fired is never stored.
 */
class Slots {
  private readonly map = new Map<string, { token: symbol; cancel: () => void }>();

  arm(key: string, clock: Clock, at: Date, fn: () => void): void {
    this.cancel(key);
    const token = Symbol(key);
    let fired = false;
    const cancel = clock.setTimer(at, () => {
      fired = true;
      if (this.map.get(key)?.token === token) this.map.delete(key);
      fn();
    });
    if (!fired) this.map.set(key, { token, cancel });
  }

  has(key: string): boolean {
    return this.map.has(key);
  }

  cancel(key: string): void {
    this.map.get(key)?.cancel();
    this.map.delete(key);
  }

  clear(): void {
    for (const e of this.map.values()) e.cancel();
    this.map.clear();
  }
}

/**
 * Runs the features' jobs on their schedules and keeps one-off timers, both in the database so a restart loses
 * nothing. All waiting goes through the injected Clock. Jobs missed while the bot was down run once if they are
 * still inside their catch-up window, and are skipped and reported otherwise (a repeating tick is skipped without a word). Three failing runs in a row pause a job.
 */
export class Scheduler implements SchedulePort {
  private started = false;
  private readonly jobSlots = new Slots();
  private readonly timerSlots = new Slots();
  private readonly firing = new Set<string>();
  private resyncAlerted = false;
  private resyncCancel: (() => void) | undefined;
  private readonly handlers = new Map<string, (payload: unknown) => Promise<void>>();
  private readonly inflight = new Set<Promise<void>>();
  private readonly running = new Set<string>();
  private readonly warnedHandlers = new Set<string>();

  constructor(private readonly d: SchedulerDeps) {}

  /** Re-arms everything stored: runs due jobs (catch-up) and fires due timers. Safe to call once. */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.reconcile(undefined, true);
    for (const t of this.d.db.prepare("SELECT * FROM timers").all() as TimerRow[]) this.armTimer(t);
    this.armResync();
  }

  /** A periodic check through the injected clock: after a sleep or a clock jump, anything already due is dispatched. */
  private armResync(): void {
    this.resyncCancel?.();
    this.resyncCancel = this.d.clock.setTimer(new Date(this.d.clock.now().getTime() + (this.d.resyncMs ?? RESYNC_MS)), () => {
      if (!this.started) return;
      try {
        this.resync();
        this.resyncAlerted = false;
      } catch (err) {
        this.d.log.error({ err: msgOf(err) }, "scheduler resync failed");
        if (!this.resyncAlerted) {
          this.resyncAlerted = true;
          this.track(this.d.bus.emit("alert.raised", {
            level: "warn",
            key: "scheduler-resync-error",
            titleVi: "Bộ hẹn giờ gặp lỗi khi kiểm tra lại",
            detailVi: "Bot không kiểm tra lại được các công việc đến hạn. Bot sẽ thử lại sau 1 phút.",
            titleEn: "The scheduler failed while checking again",
            detailEn: "The bot could not check which jobs are due. It will try again in 1 minute.",
          }));
        }
      } finally {
        this.armResync();
      }
    });
  }

  private resync(): void {
    const nowIso = this.d.clock.now().toISOString();
    for (const r of this.d.db.prepare("SELECT * FROM jobs WHERE next_run_at IS NOT NULL AND next_run_at <= ? AND paused_reason IS NULL AND active = 1").all(nowIso) as Row[]) {
      const due = r.next_run_at as string;
      this.jobSlots.cancel(r.key);
      this.track(this.onDue(r.key, due));
    }
    for (const t of this.d.db.prepare("SELECT * FROM timers WHERE at <= ?").all(nowIso) as TimerRow[]) {
      if (this.handlers.has(t.handler_id) && !this.firing.has(t.key)) this.armTimer(t);
    }
  }

  async stop(): Promise<void> {
    this.started = false;
    this.jobSlots.clear();
    this.timerSlots.clear();
    this.resyncCancel?.();
    this.resyncCancel = undefined;
    while (this.inflight.size > 0) await Promise.allSettled([...this.inflight]);
  }

  /** Reads the jobs, classes and settings again and recomputes the next run times (after a settings or timetable change). */
  regenerate(feature?: string): void {
    this.reconcile(feature, false);
  }

  list(): JobRow[] {
    return (this.d.db.prepare("SELECT * FROM jobs ORDER BY key").all() as Row[]).map((r) => ({
      key: r.key, feature: r.feature, jobId: r.job_id, classId: r.class_id, nextRunAt: date(r.next_run_at), lastRunAt: date(r.last_run_at),
      lastStatus: this.running.has(r.key) ? "running" : r.last_status, lastError: r.last_error, pausedReason: r.paused_reason, consecutiveFailures: r.consecutive_failures, active: r.active === 1,
    }));
  }

  pause(key: string, reason: string): void {
    if (!this.row(key)) throw new Error(`Unknown job "${key}"`);
    this.d.db.prepare("UPDATE jobs SET paused_reason = ? WHERE key = ?").run(reason, key);
    this.disarm(key);
  }

  /** Clears the pause and the failure count. The next run is the next due time from now; nothing is caught up. */
  resume(key: string): void {
    const row = this.row(key);
    if (!row) throw new Error(`Unknown job "${key}"`);
    this.d.db.prepare("UPDATE jobs SET paused_reason = NULL, consecutive_failures = 0 WHERE key = ?").run(key);
    const def = this.defOf(row);
    if (def) this.setNext(row, def);
    this.arm(key);
  }

  // ---- one-off timers (SchedulePort) ----

  once(key: string, at: Date, handlerId: string, payload: unknown): void {
    this.d.db
      .prepare("INSERT INTO timers (key, at, handler_id, payload_json, attempts) VALUES (?, ?, ?, ?, 0) ON CONFLICT(key) DO UPDATE SET at = excluded.at, handler_id = excluded.handler_id, payload_json = excluded.payload_json, attempts = 0")
      .run(key, at.toISOString(), handlerId, JSON.stringify(payload ?? null));
    if (this.started) this.armTimer(this.d.db.prepare("SELECT * FROM timers WHERE key = ?").get(key) as TimerRow);
  }

  cancel(key: string): void {
    this.d.db.prepare("DELETE FROM timers WHERE key = ?").run(key);
    this.timerSlots.cancel(key);
  }

  /** A timer that came due before its handler existed is fired as soon as the handler registers. */
  registerHandler(handlerId: string, fn: (payload: unknown) => Promise<void>): void {
    this.handlers.set(handlerId, fn);
    this.warnedHandlers.delete(handlerId);
    if (!this.started) return;
    for (const t of this.d.db.prepare("SELECT * FROM timers WHERE handler_id = ?").all(handlerId) as TimerRow[]) {
      if (!this.timerSlots.has(t.key) && !this.firing.has(t.key)) this.armTimer(t);
    }
  }

  private armTimer(t: TimerRow): void {
    this.timerSlots.arm(t.key, this.d.clock, new Date(t.at), () => this.track(this.fireTimer(t.key, t.at)));
  }

  private async fireTimer(key: string, expectedAt: string): Promise<void> {
    const t = this.d.db.prepare("SELECT * FROM timers WHERE key = ?").get(key) as TimerRow | undefined;
    if (!t || t.at !== expectedAt || !this.started || this.firing.has(key)) return; // cancelled, replaced or already firing
    const handler = this.handlers.get(t.handler_id);
    if (!handler) {
      // Kept; fires when the handler registers.
      if (!this.warnedHandlers.has(t.handler_id)) {
        this.warnedHandlers.add(t.handler_id);
        await this.d.bus.emit("alert.raised", {
          level: "warn",
          key: `timer-no-handler:${t.handler_id}`,
          titleVi: "Có hẹn giờ chưa có nơi xử lý",
          detailVi: `Hẹn giờ "${t.key}" đã đến hạn nhưng chưa có bộ xử lý "${t.handler_id}". Bot sẽ chạy lại khi tính năng đó được nạp.`,
          titleEn: "A timer has nothing to handle it yet",
          detailEn: `Timer "${t.key}" is due but its handler "${t.handler_id}" is not there yet. The bot runs it once that feature loads.`,
        });
      }
      return;
    }
    this.firing.add(key);
    try {
      await withCorrelation(newCorrelationId(), async () => {
        try {
          await handler(JSON.parse(t.payload_json));
          this.d.db.prepare("DELETE FROM timers WHERE key = ? AND at = ?").run(key, t.at);
        } catch (err) {
          this.d.log.error({ timer: key, handler: t.handler_id, err: msgOf(err) }, "timer handler failed");
          if (t.attempts + 1 >= TIMER_TRIES) {
            this.d.db.prepare("DELETE FROM timers WHERE key = ? AND at = ?").run(key, t.at);
            await this.d.bus.emit("alert.raised", {
              level: "warn",
              key: `timer-failed:${key}`,
              titleVi: "Hẹn giờ bị lỗi nhiều lần",
              detailVi: `Hẹn giờ "${key}" lỗi ${TIMER_TRIES} lần liên tiếp nên bot bỏ hẹn giờ này.`,
              titleEn: "A timer failed several times",
              detailEn: `Timer "${key}" failed ${TIMER_TRIES} times in a row, so the bot dropped it.`,
            });
            return;
          }
          const retryAt = new Date(this.d.clock.now().getTime() + TIMER_RETRY_MS);
          this.d.db.prepare("UPDATE timers SET attempts = attempts + 1, at = ? WHERE key = ?").run(retryAt.toISOString(), key);
          this.firing.delete(key);
          if (this.started) this.armTimer(this.d.db.prepare("SELECT * FROM timers WHERE key = ?").get(key) as TimerRow);
        }
      });
    } finally {
      this.firing.delete(key);
    }
  }

  // ---- recurring jobs ----

  private row(key: string): Row | undefined {
    return this.d.db.prepare("SELECT * FROM jobs WHERE key = ?").get(key) as Row | undefined;
  }

  private mustRow(key: string): Row {
    const r = this.row(key);
    if (!r) throw new Error(`Job row "${key}" is missing`);
    return r;
  }

  private defOf(row: Pick<Row, "feature" | "job_id">): JobDef | undefined {
    return this.d.jobs().find((j) => j.feature === row.feature && j.job.id === row.job_id)?.job;
  }

  private track(p: Promise<void>): void {
    const tracked = p.catch((err: unknown) => this.d.log.error({ err: msgOf(err) }, "scheduler task failed")).finally(() => this.inflight.delete(tracked));
    this.inflight.add(tracked);
  }

  private specOf(row: Row, def: JobDef): ScheduleSpec | undefined {
    try {
      return def.schedule(this.d.settingsOf(row.feature, row.class_id ?? undefined), row.class_id ?? undefined);
    } catch (err) {
      this.d.log.error({ job: row.key, err: msgOf(err) }, "job schedule could not be read");
      return undefined;
    }
  }

  /** The first due time after now. */
  private nextRun(row: Row, spec: ScheduleSpec | undefined): Date | null {
    if (!spec) return null;
    try {
      return nextOf(spec, this.d.clock.now(), date(row.last_scheduled_for));
    } catch (err) {
      this.d.log.error({ job: row.key, err: msgOf(err) }, "job schedule is invalid");
      return null;
    }
  }

  private setNext(row: Row, def: JobDef): void {
    this.d.db.prepare("UPDATE jobs SET next_run_at = ? WHERE key = ?").run(iso(this.nextRun(row, this.specOf(row, def))), row.key);
  }

  /** Makes the rows match the loaded jobs and classes, recomputes times, and (on start) catches up. */
  private reconcile(feature: string | undefined, atStart: boolean): void {
    const wanted = new Map<string, { feature: string; job: JobDef; classId?: string }>();
    if (atStart && !this.d.listClasses && this.d.jobs().some((j) => j.job.perClass)) this.d.log.warn({}, "per-class jobs exist but no class list is configured; they will not run");
    for (const { feature: f, job } of this.d.jobs()) {
      if (feature !== undefined && f !== feature) continue;
      if (job.perClass) {
        for (const classId of this.d.listClasses?.() ?? []) wanted.set(jobKey(f, job.id, classId), { feature: f, job, classId });
      } else wanted.set(jobKey(f, job.id), { feature: f, job });
    }
    // Rows of per-class jobs for classes that are gone. Rows of unloaded features stay (their pause state must survive).
    for (const r of this.d.db.prepare("SELECT * FROM jobs").all() as Row[]) {
      if (feature !== undefined && r.feature !== feature) continue;
      const def = this.defOf(r);
      if (def?.perClass && !wanted.has(r.key)) {
        this.disarm(r.key);
        // A paused row keeps its pause state: inactive now, active again if the class returns.
        if (r.paused_reason !== null) this.d.db.prepare("UPDATE jobs SET active = 0, next_run_at = NULL WHERE key = ?").run(r.key);
        else this.d.db.prepare("DELETE FROM jobs WHERE key = ?").run(r.key);
      }
    }
    const now = this.d.clock.now();
    for (const [key, w] of wanted) {
      const existing = this.row(key);
      if (!existing) {
        this.d.db.prepare("INSERT INTO jobs (key, feature, job_id, class_id) VALUES (?, ?, ?, ?)").run(key, w.feature, w.job.id, w.classId ?? null);
        this.setNext(this.mustRow(key), w.job);
      } else {
        // Settings or the timetable may have changed since the due time was stored (also while the bot was down),
        // so it is recomputed. A due time already in the past is left for catch-up.
        const pastDue = existing.next_run_at !== null && new Date(existing.next_run_at).getTime() <= now.getTime();
        if (existing.active === 0) this.d.db.prepare("UPDATE jobs SET active = 1 WHERE key = ?").run(key);
        if (!pastDue) this.setNext(existing, w.job);
      }
      if (atStart) this.catchUp(this.mustRow(key), w.job);
      this.arm(key);
    }
  }

  /** On start: an interrupted run, or a due time in the past, runs once if inside the window; otherwise it is skipped and reported. */
  private catchUp(row: Row, def: JobDef): void {
    if (row.paused_reason !== null) return;
    const now = this.d.clock.now();
    let scheduledFor: Date | null = null;
    if (row.last_status === "running" && row.running_for) scheduledFor = new Date(row.running_for);
    if (row.next_run_at !== null && new Date(row.next_run_at).getTime() <= now.getTime()) {
      scheduledFor = this.latestDue(row, def, new Date(row.next_run_at), now);
    }
    if (scheduledFor === null) return;
    this.track(this.dispatch(row, def, scheduledFor));
  }

  /** The last occurrence that is due by `now`, starting from the stored due time. */
  private latestDue(row: Row, def: JobDef, first: Date, now: Date): Date {
    const spec = this.specOf(row, def);
    if (!spec || "at" in spec) return first;
    let latest = first;
    for (let i = 0; i < MAX_OCCURRENCES; i++) {
      const n = nextCron(spec.cron, latest);
      if (!n || n.getTime() > now.getTime()) break;
      latest = n;
    }
    return latest;
  }

  private disarm(key: string): void {
    this.jobSlots.cancel(key);
  }

  private arm(key: string, row: Row | undefined = this.row(key)): void {
    this.disarm(key);
    if (!this.started) return;
    if (!row || row.paused_reason !== null || row.active === 0 || row.next_run_at === null || !this.defOf(row)) return;
    const due = row.next_run_at;
    this.jobSlots.arm(key, this.d.clock, new Date(due), () => this.track(this.onDue(key, due)));
  }

  private async onDue(key: string, expected: string): Promise<void> {
    const row = this.row(key);
    if (!row || !this.started || row.paused_reason !== null || row.active === 0 || row.next_run_at !== expected) return;
    const def = this.defOf(row);
    if (!def) return;
    await this.dispatch(row, def, this.latestDue(row, def, new Date(expected), this.d.clock.now()));
  }

  /** A per-class row whose class has gone is removed (kept, inactive, when paused so its pause state is not lost). */
  private retireIfClassGone(row: Row, def: JobDef): boolean {
    if (!def.perClass || row.class_id === null || !this.d.listClasses || this.d.listClasses().includes(row.class_id)) return false;
    this.d.log.warn({ job: row.key, classId: row.class_id }, "class is gone; job dropped");
    this.disarm(row.key);
    if (row.paused_reason !== null) this.d.db.prepare("UPDATE jobs SET active = 0, next_run_at = NULL WHERE key = ?").run(row.key);
    else this.d.db.prepare("DELETE FROM jobs WHERE key = ?").run(row.key);
    return true;
  }

  /** Decides whether the due run still happens, advances the schedule, then runs the job. `row`: as just read. */
  private async dispatch(row: Row, def: JobDef, scheduledFor: Date): Promise<void> {
    const key = row.key;
    if (this.retireIfClassGone(row, def)) return;
    const now = this.d.clock.now();
    const lateMs = Math.max(0, now.getTime() - scheduledFor.getTime());
    // Move on first, so the next occurrence is armed whatever happens to this run.
    const moved: Row = { ...row, last_scheduled_for: scheduledFor.toISOString() };
    const next = this.nextRun(moved, this.specOf(row, def));
    moved.next_run_at = iso(next);
    this.d.db.prepare("UPDATE jobs SET last_scheduled_for = ?, next_run_at = ? WHERE key = ?").run(moved.last_scheduled_for, moved.next_run_at, key);
    this.arm(key, moved);

    // A real timer always fires a little late: "no catch-up" means minutes, not milliseconds.
    if (lateMs > Math.max(def.catchUpMinutes * MINUTE, TIMER_GRACE_MS)) {
      this.d.db.prepare("UPDATE jobs SET last_status = 'skipped', last_error = NULL, running_for = NULL WHERE key = ?").run(key);
      const spec = this.specOf(row, def);
      const again = spec && "cron" in spec ? nextCron(spec.cron, scheduledFor) : null;
      if (again && again.getTime() - scheduledFor.getTime() < REPEATS_WITHIN_MS) {
        this.d.log.info({ job: key, scheduledFor: scheduledFor.toISOString() }, "a repeating job missed its time; the next one runs");
        return;
      }
      await this.d.bus.emit("alert.raised", {
        level: "warn",
        key: `job-skipped:${key}`,
        titleVi: "Một công việc định kỳ đã bị bỏ qua",
        detailVi: `Công việc "${key}" đáng lẽ chạy lúc ${vnStamp(scheduledFor)} nhưng bot không chạy kịp trong ${def.catchUpMinutes} phút nên bỏ qua.`,
        titleEn: "A scheduled job was skipped",
        detailEn: `Job "${key}" should have run at ${vnStamp(scheduledFor)} but the bot could not run it within ${def.catchUpMinutes} minutes, so it was skipped.`,
      });
      return;
    }
    if (this.running.has(key)) {
      this.d.log.warn({ job: key }, "job still running; this occurrence is skipped");
      return;
    }
    const ctx = this.d.ctxOf(row.feature);
    if (!ctx) {
      this.d.log.error({ job: key }, "job's feature is not loaded");
      await this.d.bus.emit("alert.raised", {
        level: "warn",
        key: `job-no-feature:${key}`,
        titleVi: "Công việc định kỳ không chạy được",
        detailVi: `Công việc "${key}" đến giờ chạy nhưng tính năng "${row.feature}" chưa được nạp.`,
        titleEn: "A scheduled job could not run",
        detailEn: `Job "${key}" is due but feature "${row.feature}" is not loaded.`,
      });
      return;
    }
    await this.execute(row, def, ctx, scheduledFor, lateMs > LATE_AFTER_MS, next !== null && next.getTime() - now.getTime() <= OFTEN_MS);
  }

  private async execute(row: Row, def: JobDef, ctx: FeatureCtx, scheduledFor: Date, late: boolean, often: boolean): Promise<void> {
    const key = row.key;
    this.running.add(key);
    const began = this.d.clock.now().toISOString();
    if (!often) this.d.db.prepare("UPDATE jobs SET last_status = 'running', running_for = ?, last_run_at = ? WHERE key = ?").run(scheduledFor.toISOString(), began, key);
    let error: string | undefined;
    await withCorrelation(newCorrelationId(), async () => {
      try {
        await def.run(ctx, { ...(row.class_id !== null ? { classId: row.class_id } : {}), scheduledFor, late });
      } catch (err) {
        error = msgOf(err);
        this.d.log.error({ job: key, err: error }, "job failed");
      }
    });
    this.running.delete(key);
    if (error === undefined) {
      this.d.db.prepare("UPDATE jobs SET last_status = 'done', last_run_at = ?, last_error = NULL, running_for = NULL, consecutive_failures = 0 WHERE key = ?").run(began, key);
      return;
    }
    const failures = (this.row(key)?.consecutive_failures ?? 0) + 1;
    this.d.db.prepare("UPDATE jobs SET last_status = 'error', last_run_at = ?, last_error = ?, running_for = NULL, consecutive_failures = ? WHERE key = ?").run(began, error, failures, key);
    if (failures >= FAILURES_BEFORE_PAUSE) {
      // People see a short Vietnamese reason; the error itself stays in last_error and the log.
      this.d.log.warn({ job: key, failures, error }, "job paused after repeated failures");
      this.pause(key, `Lỗi ${failures} lần liên tiếp (chi tiết trong nhật ký và gói báo lỗi)`);
      await this.d.bus.emit("alert.raised", {
        level: "warn",
        key: `job-paused:${key}`,
        titleVi: "Một công việc định kỳ đã bị tạm dừng",
        detailVi: `Công việc "${key}" lỗi ${failures} lần liên tiếp nên bot tạm dừng nó. Khi lỗi đã được sửa, bấm “Chạy lại” ở Bảng điều khiển, mục Bảo trì, phần “Công việc bị tạm dừng”.`,
        titleEn: "A scheduled job was paused",
        detailEn: `Job "${key}" failed ${failures} times in a row, so the bot paused it. Once the error is fixed, press “Run again” on the dashboard, Maintenance, “Paused jobs”.`,
      });
    }
  }
}
