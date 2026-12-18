import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { UpdateStatus } from "./ipc.js";
import type { LogFn } from "./log.js";
import { realTimers, type Timers } from "./supervisor.js";
import type { Notify } from "./telegram.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Later than this after the set time (the PC slept), the day is skipped. */
const LATE_MS = 30 * MINUTE;
const VN_OFFSET = 7 * HOUR;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
/** Used until the bot has written its setting (and when health.json cannot be read). */
const DEFAULT = { auto: true, at: "03:00" };

/** The parts of the Updater the daily run uses. */
export type AutoUpdatePort = {
  /** True while an update or rollback (for example a manual one) is running. */
  readonly running: boolean;
  runUpdate(o?: { auto?: boolean }): Promise<UpdateStatus>;
};

export type AutoUpdaterOptions = {
  dataDir: string;
  updater: AutoUpdatePort;
  timers?: Timers;
  notify?: Notify;
  log?: LogFn;
};

/** The next moment (ms) after `nowMs` that is `at` (HH:MM) in Vietnam (UTC+7, no DST), whatever the machine's time zone. */
export function nextVnTime(at: string, nowMs: number): number {
  const m = TIME.exec(at) ?? TIME.exec(DEFAULT.at)!;
  const vn = new Date(nowMs + VN_OFFSET);
  let t = Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate(), Number(m[1]), Number(m[2])) - VN_OFFSET;
  while (t <= nowMs) t += DAY;
  return t;
}

/**
 * The machine installs releases by itself: every day at the time set on the admin page (setting `updates.autoAt`,
 * default 03:00 Vietnam time) it runs the same update as "Cập nhật bây giờ" (backup, migrate, 5-minute watch,
 * rollback). The bot writes the setting, and whether a broadcast is going out, into `data/health.json`; the time is
 * read again every hour. A day is skipped (and tried again the next day) while paused (`updates.auto` off), while a
 * broadcast is going out, while another update runs, and on a moved data folder. Telegram gets one info line after
 * an update and a warning when it failed or was rolled back.
 */
export class AutoUpdater {
  private readonly timers: Timers;
  private readonly log: LogFn;
  private runTimer: unknown;
  private checkTimer: unknown;
  private armedFor: number | undefined;
  private inflight: Promise<void> = Promise.resolve();
  private started = false;
  /** True while this class's own run is updating (not a manual one). */
  private auto = false;
  private known: { auto: boolean; at: string };

  constructor(private readonly o: AutoUpdaterOptions) {
    this.timers = o.timers ?? realTimers;
    this.log = o.log ?? (() => undefined);
    this.known = this.loadKnown();
  }

  private get knownFile(): string {
    return join(this.o.dataDir, "update-schedule.json");
  }

  /** The last setting seen in health.json, kept by this launcher so a pause outlives a restart of the launcher too. */
  private loadKnown(): { auto: boolean; at: string } {
    try {
      const k = JSON.parse(readFileSync(this.knownFile, "utf8")) as { auto?: unknown; at?: unknown };
      if (typeof k.auto === "boolean" && typeof k.at === "string" && TIME.test(k.at)) return { auto: k.auto, at: k.at };
    } catch {
      // none yet, or damaged: the default
    }
    return { ...DEFAULT };
  }

  private saveKnown(): void {
    try {
      mkdirSync(this.o.dataDir, { recursive: true });
      writeFileSync(`${this.knownFile}.tmp`, `${JSON.stringify(this.known)}\n`);
      renameSync(`${this.knownFile}.tmp`, this.knownFile);
    } catch (err) {
      this.log(`could not write update-schedule.json: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** When the next run is due (ms), while started. */
  get nextAt(): number | undefined {
    return this.armedFor;
  }

  start(): void {
    this.started = true;
    this.arm();
    this.armCheck();
  }

  stop(): void {
    this.started = false;
    this.timers.clearTimeout(this.runTimer);
    this.timers.clearTimeout(this.checkTimer);
    this.runTimer = this.checkTimer = this.armedFor = undefined;
  }

  /** Resolves when the run in progress (if any) has finished. */
  idle(): Promise<void> {
    return this.inflight;
  }

  /**
   * The setting from health.json. A heartbeat without it (a bot that failed to start writes a bare one) keeps the
   * last one seen, also across launcher restarts (`data/update-schedule.json`), so a pause holds while the bot is down.
   */
  private schedule(): { auto: boolean; at: string; broadcasting: boolean } {
    let h: { updates?: { auto?: unknown; at?: unknown }; broadcasting?: unknown } = {};
    try {
      h = JSON.parse(readFileSync(join(this.o.dataDir, "health.json"), "utf8")) as typeof h;
    } catch {
      // missing or caught half-written: the last known setting applies
    }
    if (typeof h.updates?.auto === "boolean" && typeof h.updates.at === "string" && TIME.test(h.updates.at)) {
      const next = { auto: h.updates.auto, at: h.updates.at };
      if (next.auto !== this.known.auto || next.at !== this.known.at) {
        this.known = next;
        this.saveKnown();
      }
    }
    return { ...this.known, broadcasting: h.broadcasting === true };
  }

  /** (Re)arms the run timer for the next due time; nothing changes when it is already armed for that moment. */
  private arm(): void {
    if (!this.started) return;
    const due = nextVnTime(this.schedule().at, this.timers.now());
    if (due === this.armedFor) return;
    this.timers.clearTimeout(this.runTimer);
    this.armedFor = due;
    this.runTimer = this.timers.setTimeout(() => this.fire(), due - this.timers.now());
  }

  /** Every hour: pick up a changed time. */
  private armCheck(): void {
    this.checkTimer = this.timers.setTimeout(() => {
      if (!this.started) return;
      this.arm();
      this.armCheck();
    }, HOUR);
  }

  private fire(): void {
    const due = this.armedFor ?? this.timers.now();
    this.runTimer = this.armedFor = undefined;
    // A machine that slept through the time wakes up with the timer overdue: not a good moment, wait for tomorrow.
    if (this.timers.now() - due > LATE_MS) {
      this.log(`automatic update skipped: woke up ${Math.round((this.timers.now() - due) / MINUTE)} min after the set time; trying again tomorrow`);
      this.arm();
      return;
    }
    this.inflight = this.attempt().catch((err: unknown) => this.log(`automatic update failed unexpectedly: ${err instanceof Error ? err.message : String(err)}`)).finally(() => this.arm());
  }

  private async attempt(): Promise<void> {
    const s = this.schedule();
    if (!s.auto) return this.log("automatic update paused on the admin page; not checking today");
    if (existsSync(join(this.o.dataDir, "MOVED.txt"))) return this.log("automatic update skipped: the data folder was moved");
    if (s.broadcasting) return this.log("automatic update skipped: a broadcast is going out; trying again tomorrow");
    if (this.o.updater.running) return this.log("automatic update skipped: another update is running; trying again tomorrow");
    this.log("automatic update: checking for a new release");
    this.auto = true;
    let r: UpdateStatus;
    try {
      r = await this.o.updater.runUpdate({ auto: true });
    } finally {
      this.auto = false;
    }
    if (r.state === "done") {
      await this.notify(
        `[Thông tin] Linglot đã tự cập nhật lên bản ${r.to ?? "mới"}${r.from ? ` (từ bản ${r.from})` : ""}.\n\n[Information] Linglot updated itself to ${r.to ? `version ${r.to}` : "a new version"}${r.from ? ` (from version ${r.from})` : ""}.`,
      );
    }
    else if (r.state === "rolled_back" || r.state === "failed") await this.notify(
      // Both halves only when both languages exist: a status from an older launcher has no English, and is not repeated.
      r.messageEn !== undefined && r.messageEn !== "" && r.messageEn !== r.messageVi
        ? `[Chú ý] Tự cập nhật không thành công: ${r.messageVi}\n\n[Attention] The automatic update did not succeed: ${r.messageEn}`
        : `[Chú ý] Tự cập nhật không thành công: ${r.messageVi}`,
    );
  }

  /**
   * The updater calls this just before the launcher exits to swap itself (exit 75): during an automatic run, Tri gets a
   * line now, because nothing after the exit can send one. The update then finishes in the next launcher.
   */
  async onLauncherRestart(s: UpdateStatus): Promise<void> {
    if (!this.auto) return;
    await this.notify(
      `[Thông tin] Tự cập nhật: đang thay trình khởi chạy để cài bản ${s.to ?? "mới"}; việc cập nhật tự tiếp tục sau khi khởi động lại.\n\n[Information] Automatic update: replacing the launcher to install ${s.to ? `version ${s.to}` : "a new version"}; the update carries on by itself after the restart.`,
    );
  }

  private async notify(text: string): Promise<void> {
    try {
      await this.o.notify?.(text);
    } catch {
      // the notifier logs its own failures
    }
  }
}
