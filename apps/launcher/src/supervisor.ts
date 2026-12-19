import { fork as nodeFork } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { idleHandler, parseBotMessage, writeUpdateStatus, type LauncherMessage, type OverrideDefault, type RequestHandler, type UpdateStatus } from "./ipc.js";
import type { LogFn } from "./log.js";
import { writePendingAlert } from "./alerts.js";
import { readManifest } from "./manifest.js";
import { newestVersion, readPointer, VERIFIED_FILE, versionDir, writePointer } from "./pointer.js";
import type { Notify } from "./telegram.js";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** After a crash: 5 s, 30 s, 2 min, then every 10 min. */
export const CRASH_BACKOFF_MS = [5 * SECOND, 30 * SECOND, 2 * MINUTE, 10 * MINUTE];
/** After exit code 3 (another bot holds the lock, or a start refusal). */
export const LOCKED_BACKOFF_MS = [30 * SECOND, 2 * MINUTE, 10 * MINUTE];
/** Refused the lock for this long without a break: tell Telegram (the bot is down, so it cannot raise alerts itself). */
export const LOCKED_ALERT_AFTER_MS = 30 * MINUTE;
export const LOCKED_ALERT_EVERY_MS = 6 * HOUR;
export const STABLE_AFTER_MS = 60 * MINUTE;
export const MOVED_CHECK_MS = MINUTE;
export const HEARTBEAT_CHECK_MS = 30 * SECOND;
export const STALE_MS = 3 * MINUTE;
export const STALE_STARTING_MS = 10 * MINUTE;
export const STOP_GRACE_MS = 30 * SECOND;
export const STOP_AFTER_KILL_MS = 10 * SECOND;
export const CRASH_LOOP_COUNT = 5;
export const CRASH_LOOP_WINDOW_MS = 30 * MINUTE;

export type Timers = { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(handle: unknown): void; now(): number };
export const realTimers: Timers = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout), now: () => Date.now() };

/** The parts of a child process the supervisor uses. */
export type ChildLike = {
  readonly pid?: number | undefined;
  send(message: unknown): boolean;
  kill(): boolean;
  on(event: "exit", fn: (code: number | null, signal: string | null) => void): unknown;
  on(event: "message", fn: (m: unknown) => void): unknown;
  on(event: "error", fn: (e: Error) => void): unknown;
};
export type ForkFn = (modulePath: string, args: string[], o: { cwd: string; env: NodeJS.ProcessEnv; execPath: string }) => ChildLike;

const realFork: ForkFn = (modulePath, args, o) =>
  nodeFork(modulePath, args, { cwd: o.cwd, env: o.env, execPath: o.execPath, stdio: ["ignore", "ignore", "ignore", "ipc"], windowsHide: true });

export type SupervisorOptions = {
  root: string;
  nodeExe: string;
  /** Default `<root>/data`. */
  dataDir?: string;
  timers?: Timers;
  fork?: ForkFn;
  log?: LogFn;
  /** Telegram (or anything else) for when the bot keeps crashing; failures are the notifier's own business. */
  notify?: Notify;
  /** Answers update/rollback/status requests from the bot (the updater). */
  onRequest?: RequestHandler;
  /** The bot reported a failed scheduled job (the updater's 24-hour watch). */
  onJobError?: (job: string, at: string) => void;
  /**
   * The bot keeps crashing. Returns true when the updater takes over (a recent update is rolled back, with its own
   * alert); then the supervisor neither restarts the bot nor raises its own crash-loop alert.
   */
  onCrashLoop?: () => boolean;
};

export type SupervisorState = "stopped" | "running" | "waiting" | "moved";

/** Starts the bot, restarts it, watches its heartbeat and relays its update requests. */
export class Supervisor {
  private readonly dataDir: string;
  private readonly timers: Timers;
  private readonly fork: ForkFn;
  private readonly log: LogFn;
  private readonly onRequest: RequestHandler;

  private state_: SupervisorState = "stopped";
  private child: ChildLike | undefined;
  private startedAt = 0;
  private intent: "none" | "shutdown" | "recycle" = "none";
  private exitWaiter: { promise: Promise<void>; resolve: () => void } | undefined;
  private restartTimer: unknown;
  private movedTimer: unknown;
  /** The bot already served the move page for the current MOVED.txt (it is started once for that, not again). */
  private movedServed = false;
  private watchTimer: unknown;
  private killTimer: unknown;
  private crashFailures = 0;
  private lockedFailures = 0;
  private lockedSince: number | undefined;
  private lockedNotifiedAt: number | undefined;
  private crashTimes: number[] = [];
  private quickZeroExits: number[] = [];
  private lastAlertAt: number | undefined;
  private pointerBrokenAlertAt: number | undefined;
  private pointerBadAlertAt: number | undefined;
  private noVersionNotifiedAt: number | undefined;
  private runningVersion_: string | undefined;
  private shutdown = false;
  private exits_ = 0;
  private overridesWaiters = new Set<(items: OverrideDefault[] | undefined) => void>();

  constructor(private readonly o: SupervisorOptions) {
    this.dataDir = o.dataDir ?? join(o.root, "data");
    this.timers = o.timers ?? realTimers;
    this.fork = o.fork ?? realFork;
    this.log = o.log ?? (() => undefined);
    this.onRequest = o.onRequest ?? idleHandler(() => new Date(this.timers.now()));
  }

  get state(): SupervisorState {
    return this.state_;
  }

  /** The version of the bot process running now (set when it is started, cleared when it exits). */
  get runningVersion(): string | undefined {
    return this.runningVersion_;
  }

  /** How many times a bot process has exited since this supervisor was made (the updater's health watch). */
  get exits(): number {
    return this.exits_;
  }

  /** Writes `data/update-status.json` and sends the status to the bot, if one runs. */
  pushStatus(status: UpdateStatus): void {
    try {
      writeUpdateStatus(this.dataDir, status);
    } catch (err) {
      this.log(`could not write update-status.json: ${err instanceof Error ? err.message : String(err)}`);
    }
    this.sendToBot({ type: "update-status", status });
  }

  /** Tells the bot a launcher alert file is waiting in `data/alerts/pending`. */
  nudgeAlerts(): void {
    this.sendToBot({ type: "alerts-pending" });
  }

  /** Asks the running bot for its setting overrides; undefined when no bot runs or it does not answer in time. */
  requestOverrides(timeoutMs: number): Promise<OverrideDefault[] | undefined> {
    if (!this.child || !this.sendToBot({ type: "overrides-request" })) return Promise.resolve(undefined);
    return new Promise((resolve) => {
      const done = (items: OverrideDefault[] | undefined): void => {
        this.timers.clearTimeout(timer);
        this.overridesWaiters.delete(done);
        resolve(items);
      };
      const timer = this.timers.setTimeout(() => done(undefined), timeoutMs);
      this.overridesWaiters.add(done);
    });
  }

  private sendToBot(m: LauncherMessage): boolean {
    try {
      return this.child?.send(m) ?? false;
    } catch {
      return false;
    }
  }

  start(): void {
    this.shutdown = false;
    if (this.child) {
      // A bot that survived stop() is still on its way out: when it finally exits, it is restarted.
      this.intent = "none";
      return;
    }
    this.launch();
  }

  /**
   * Asks the bot to stop, kills it after 30 s, and does not restart it. Resolves true once it is gone, false when it
   * survived the kill too (given up after 10 more seconds).
   */
  async stop(): Promise<boolean> {
    this.shutdown = true;
    this.intent = "shutdown";
    this.clearAll();
    this.state_ = "stopped";
    if (this.child) await this.terminate();
    return this.child === undefined;
  }

  private get movedFile(): string {
    return join(this.dataDir, "MOVED.txt");
  }

  private launch(): void {
    this.restartTimer = undefined;
    if (this.shutdown || this.child) return;
    if (existsSync(this.movedFile)) {
      // Once per MOVED.txt the bot is started anyway: it runs no bot, only the page that hands out the move file
      // (the old machine may have restarted before it was downloaded), and exits 2 when told to stop.
      if (this.movedServed) return this.idleUntilMoved("MOVED.txt present; the bot is not started");
      this.movedServed = true;
      this.log("MOVED.txt present; starting the bot once to serve the move page");
    }
    const named = readPointer(this.o.root);
    // A pointer at a version whose folder or bot.mjs is gone is as broken as an unreadable one.
    const bad = named !== null && existsSync(join(versionDir(this.o.root, named), "BAD"));
    const version = named !== null && !bad && existsSync(join(versionDir(this.o.root, named), "bot.mjs")) ? named : this.recoverPointer(bad ? named : undefined);
    if (version === null) {
      this.noGoodVersion();
      return this.later(MINUTE);
    }
    const dir = versionDir(this.o.root, version);
    const script = join(dir, "bot.mjs");
    let child: ChildLike;
    try {
      if (!existsSync(script)) throw new Error(`${script} does not exist`);
      child = this.fork(script, ["start"], { cwd: dir, execPath: this.o.nodeExe, env: { ...process.env, LINGLOT_ROOT: this.o.root, LINGLOT_DATA: this.dataDir } });
    } catch (err) {
      this.log(`could not start version ${version}: ${err instanceof Error ? err.message : String(err)}`);
      this.onExit(1, undefined, this.timers.now());
      return;
    }
    this.child = child;
    this.runningVersion_ = version;
    this.startedAt = this.timers.now();
    this.intent = "none";
    this.state_ = "running";
    let done = false;
    const once = (code: number | null): void => {
      if (done) return;
      done = true;
      this.onExit(code, child, this.startedAt);
    };
    child.on("exit", (code) => once(code));
    child.on("error", (e) => {
      this.log(`bot process error: ${e.name}`);
      if (child.pid === undefined) once(1);
    });
    child.on("message", (m) => void this.handleMessage(child, m));
    this.log(`started version ${version} (pid ${child.pid ?? "?"})`);
    this.armWatch();
  }

  /** Usable as a fallback: bot.mjs and a manifest, not half-extracted, not marked BAD. Its build, or undefined. */
  private goodBuild(dir: string): number | undefined {
    if (dir.endsWith(".partial") || existsSync(join(dir, "BAD")) || !existsSync(join(dir, "bot.mjs"))) return undefined;
    try {
      return readManifest(dir).build;
    } catch {
      return undefined;
    }
  }

  /**
   * The version an update came from (`data/update-status.json`), but only while that update runs, or when it failed
   * or was rolled back in the last 24 h: an old `from` says nothing about which version to run now.
   */
  private updaterFrom(): string | undefined {
    try {
      const s = JSON.parse(readFileSync(join(this.dataDir, "update-status.json"), "utf8")) as { from?: unknown; state?: unknown; at?: unknown };
      if (typeof s.from !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(s.from)) return undefined;
      const active = ["checking", "downloading", "verifying", "testing", "switching", "watching"].includes(String(s.state));
      const recentFailure = (s.state === "failed" || s.state === "rolled_back") && typeof s.at === "string" && this.timers.now() - Date.parse(s.at) < 24 * HOUR;
      return active || recentFailure ? s.from : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * current.txt is unreadable, names a missing version, or names one the updater marked BAD. Use the version the
   * updater came from when it is good, else the newest good version whose download was verified (VERIFIED, written by
   * the updater and the installer); never an unverified or half-extracted one. Repair the pointer and alert (each
   * kind at most every 30 min; critical for BAD).
   */
  private recoverPointer(badVersion?: string): string | null {
    const now = this.timers.now();
    const versions = join(this.o.root, "versions");
    const from = this.updaterFrom();
    const found = from !== undefined && from !== badVersion && this.goodBuild(versionDir(this.o.root, from)) !== undefined
      ? from
      : newestVersion(versions, "bot.mjs", (d) => (existsSync(join(d, VERIFIED_FILE)) ? this.goodBuild(d) : undefined));
    const why = badVersion !== undefined ? `current.txt names version ${badVersion}, which is marked BAD` : "current.txt is unreadable or names a missing version";
    this.log(found === null ? `${why}, and no good installed version was found` : `${why}; using version ${found}`);
    if (badVersion !== undefined) {
      if (this.pointerBadAlertAt === undefined || now - this.pointerBadAlertAt >= CRASH_LOOP_WINDOW_MS) {
        this.pointerBadAlertAt = now;
        writePendingAlert(this.dataDir, {
          level: "critical",
          key: "launcher.pointer-bad",
          titleVi: `Không chạy bản lỗi ${badVersion}`,
          detailVi: found === null
            ? `Tệp con trỏ chỉ tới bản ${badVersion}, bản này đã bị đánh dấu lỗi, và không còn bản tốt nào trên máy. Bot chưa chạy; báo Tri ngay.`
            : `Tệp con trỏ chỉ tới bản ${badVersion}, bản này đã bị đánh dấu lỗi, nên bộ khởi chạy dùng bản ${found}. Báo Tri.`,
          titleEn: `Not running the bad version ${badVersion}`,
          detailEn: found === null
            ? `The version pointer names ${badVersion}, which is marked bad, and no good version is left on this computer. The bot is not running; tell Tri now.`
            : `The version pointer names ${badVersion}, which is marked bad, so the launcher runs version ${found}. Tell Tri.`,
        }, now);
      }
    } else if (this.pointerBrokenAlertAt === undefined || now - this.pointerBrokenAlertAt >= CRASH_LOOP_WINDOW_MS) {
      this.pointerBrokenAlertAt = now;
      writePendingAlert(this.dataDir, {
        level: "warn",
        key: "launcher.pointer-broken",
        titleVi: "Tệp con trỏ phiên bản bị hỏng",
        detailVi: found === null ? "Tệp con trỏ phiên bản bị hỏng và không tìm thấy bản cài đặt nào để dùng. Bot chưa chạy; cần cài lại hoặc báo Tri." : `Tệp con trỏ phiên bản bị hỏng, đã dùng bản ${found}`,
        titleEn: "The version pointer file is broken",
        detailEn: found === null ? "The version pointer file is broken and no installed version was found. The bot is not running; reinstall or tell Tri." : `The version pointer file is broken; version ${found} was used`,
      }, now);
    }
    if (found !== null) {
      try {
        writePointer(this.o.root, found);
      } catch {
        // the fallback still runs this time
      }
    }
    return found;
  }

  /**
   * No version can run: the bot cannot start and so cannot raise alerts itself. Tell Telegram directly (the
   * launcher's own sender, at most once an hour) and put the reason in health.json for the doctor and the installer.
   */
  private noGoodVersion(): void {
    const now = this.timers.now();
    const reasonVi = "Không có bản Linglot nào chạy được trên máy này (bản lỗi hoặc thiếu tệp). Bot chưa chạy; báo Tri ngay.";
    const reasonEn = "No Linglot version on this computer can run (faulty or missing files). The bot is not running; tell Tri now.";
    try {
      mkdirSync(this.dataDir, { recursive: true });
      const body = `${JSON.stringify({
        at: new Date(now).toISOString(), version: "", pid: process.pid, phase: "failed", state: "no-good-version", reasonVi, reasonEn,
        channel: { connected: false }, queue: { queued: 0, drafts: 0 }, features: { loaded: [], failed: [] },
      }, null, 2)}\n`;
      writeFileSync(join(this.dataDir, "health.json.tmp"), body);
      renameSync(join(this.dataDir, "health.json.tmp"), join(this.dataDir, "health.json"));
    } catch (err) {
      this.log(`could not write health.json: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (this.noVersionNotifiedAt !== undefined && now - this.noVersionNotifiedAt < HOUR) return;
    // Until it is known to have gone out, the next try is in 5 minutes; a sent line holds for an hour.
    this.noVersionNotifiedAt = now - HOUR + 5 * MINUTE;
    this.log("no good version to run; telling Telegram directly");
    void Promise.resolve(this.o.notify?.(`[Nghiêm trọng] Bot Linglot không chạy được\n${reasonVi}\n\n[Critical] The Linglot bot cannot run\n${reasonEn}`))
      .then((sent) => {
        if (sent !== false) this.noVersionNotifiedAt = now;
      })
      .catch(() => undefined);
  }

  private onExit(code: number | null, child: ChildLike | undefined, startedAt: number): void {
    const now = this.timers.now();
    const uptime = now - startedAt;
    const intent = this.intent;
    if (child !== undefined) {
      this.exits_++;
      this.child = undefined;
      this.runningVersion_ = undefined;
      for (const w of [...this.overridesWaiters]) w(undefined);
      this.timers.clearTimeout(this.killTimer);
      this.timers.clearTimeout(this.watchTimer);
      this.exitWaiter?.resolve();
      this.exitWaiter = undefined;
    }
    this.intent = "none";
    this.log(`bot exited with code ${code ?? "none"} after ${Math.round(uptime / SECOND)} s${intent === "none" ? "" : ` (${intent})`}`);
    if (this.shutdown || intent === "shutdown") {
      this.state_ = "stopped";
      return;
    }
    if (child !== undefined && uptime >= STABLE_AFTER_MS) {
      this.crashFailures = 0;
      this.lockedFailures = 0;
    }
    if (code === 2) return this.idleUntilMoved("the data folder was moved (exit code 2); idling");
    if (intent === "recycle") return this.crashed(code, now);
    if (code === 3) {
      const delay = LOCKED_BACKOFF_MS[Math.min(this.lockedFailures++, LOCKED_BACKOFF_MS.length - 1)]!;
      this.log(`start refused (exit code 3); trying again in ${Math.round(delay / SECOND)} s`);
      this.lockedSince ??= now;
      if (now - this.lockedSince >= LOCKED_ALERT_AFTER_MS) this.raiseLocked(now);
      return this.later(delay);
    }
    this.lockedSince = undefined;
    if (code === 0) {
      this.quickZeroExits = this.quickZeroExits.filter((t) => now - t < 30 * SECOND);
      this.quickZeroExits.push(now);
      if (this.quickZeroExits.length < 3) {
        this.state_ = "waiting";
        return this.launch();
      }
      this.log("the bot keeps exiting with code 0; treating it as a crash");
    }
    this.crashed(code, now);
  }

  private crashed(code: number | null, now: number): void {
    this.crashTimes = this.crashTimes.filter((t) => now - t < CRASH_LOOP_WINDOW_MS);
    this.crashTimes.push(now);
    const loop = this.crashTimes.length >= CRASH_LOOP_COUNT;
    const delay = loop ? CRASH_BACKOFF_MS[CRASH_BACKOFF_MS.length - 1]! : CRASH_BACKOFF_MS[Math.min(this.crashFailures, CRASH_BACKOFF_MS.length - 1)]!;
    this.crashFailures++;
    if (loop && this.o.onCrashLoop?.()) {
      this.log("crash loop soon after an update; the updater goes back to the last good version");
      return;
    }
    if (loop && (this.lastAlertAt === undefined || now - this.lastAlertAt >= CRASH_LOOP_WINDOW_MS)) {
      this.lastAlertAt = now;
      this.raiseCrashLoop(this.crashTimes.length, code, now);
    }
    this.log(`restarting in ${Math.round(delay / SECOND)} s`);
    this.later(delay);
  }

  private raiseCrashLoop(count: number, code: number | null, now: number): void {
    const titleVi = "Bot Linglot liên tục bị lỗi";
    const detailVi = `Bot đã dừng bất thường ${count} lần trong 30 phút gần nhất (mã thoát cuối: ${code ?? "không rõ"}). Bộ khởi chạy vẫn thử lại mỗi 10 phút. Báo Tri ngay; nhật ký ở thư mục data\\logs.`;
    const titleEn = "The Linglot bot keeps crashing";
    const detailEn = `The bot stopped unexpectedly ${count} times in the last 30 minutes (last exit code: ${code ?? "unknown"}). The launcher keeps trying every 10 minutes. Tell Tri now; the logs are in data\\logs.`;
    if (!writePendingAlert(this.dataDir, { level: "critical", key: "launcher.crash-loop", titleVi, detailVi, titleEn, detailEn }, now)) this.log("could not write the crash-loop alert file");
    this.log(`crash loop: ${count} crashes in 30 min; alert written`);
    void this.o.notify?.(`${titleVi}\n${detailVi}\n\n${titleEn}\n${detailEn}`);
  }

  /** The bot has been refused its lock for half an hour: a lock left behind would keep it down for good, silently. */
  private raiseLocked(now: number): void {
    if (this.lockedNotifiedAt !== undefined && now - this.lockedNotifiedAt < LOCKED_ALERT_EVERY_MS) return;
    this.lockedNotifiedAt = now;
    const minutes = Math.round((now - (this.lockedSince ?? now)) / MINUTE);
    const titleVi = "Bot Linglot không khởi động được: tệp khóa báo đang có bot khác chạy";
    const detailVi = `Đã ${minutes} phút bot bị từ chối vì tệp data\\bot.lock báo một bot khác đang chạy trên máy này. Nếu cô/anh đang chạy thử bot, hãy dừng bản chạy thử. Nếu không, khởi động lại máy tính (tệp khóa cũ sẽ tự hết hiệu lực), hoặc xóa tệp data\\bot.lock; bộ khởi chạy tự thử lại mỗi 10 phút. Vẫn không được thì báo Tri.`;
    const titleEn = "The Linglot bot cannot start: the lock file says another bot is running";
    const detailEn = `For ${minutes} minutes the bot has been refused because data\\bot.lock says another bot is running on this computer. If a trial run of the bot is open, stop it. Otherwise restart the computer (the old lock then no longer counts), or delete data\\bot.lock; the launcher tries again every 10 minutes. If that does not help, tell Tri.`;
    this.log(`start refused for ${minutes} min; telling Telegram directly`);
    void Promise.resolve(this.o.notify?.(`[Nghiêm trọng] ${titleVi}\n${detailVi}\n\n[Critical] ${titleEn}\n${detailEn}`)).catch(() => undefined);
  }

  private later(ms: number): void {
    this.state_ = "waiting";
    this.timers.clearTimeout(this.restartTimer);
    this.restartTimer = this.timers.setTimeout(() => this.launch(), ms);
  }

  private idleUntilMoved(why: string): void {
    this.log(why);
    this.state_ = "moved";
    this.timers.clearTimeout(this.movedTimer);
    const check = (): void => {
      if (this.shutdown) return;
      if (existsSync(this.movedFile)) {
        this.movedTimer = this.timers.setTimeout(check, MOVED_CHECK_MS);
        return;
      }
      this.log("MOVED.txt removed; starting the bot");
      this.movedTimer = undefined;
      this.movedServed = false;
      this.launch();
    };
    this.movedTimer = this.timers.setTimeout(check, MOVED_CHECK_MS);
  }

  private armWatch(): void {
    this.timers.clearTimeout(this.watchTimer);
    this.watchTimer = this.timers.setTimeout(() => {
      this.checkHeartbeat();
      if (this.child && !this.shutdown) this.armWatch();
    }, HEARTBEAT_CHECK_MS);
  }

  /** Restarts the bot when `health.json` is older than 3 min (10 min while it is starting or waiting for a QR scan); never after a move. */
  checkHeartbeat(): void {
    if (!this.child || this.intent !== "none") return;
    // A bot that wrote MOVED.txt has stopped its own work on purpose and only serves the move file until the person
    // stops the service (or the PC restarts): its silence is not a hang.
    if (existsSync(this.movedFile)) return;
    const now = this.timers.now();
    let at = 0;
    let phase = "starting";
    try {
      const h = JSON.parse(readFileSync(join(this.dataDir, "health.json"), "utf8")) as { at?: unknown; phase?: unknown };
      if (typeof h.at === "string" && !Number.isNaN(Date.parse(h.at))) at = Date.parse(h.at);
      if (typeof h.phase === "string") phase = h.phase;
    } catch {
      // no readable heartbeat yet: the clock runs from the start of this process
    }
    // A heartbeat from before this process started belongs to an earlier run.
    if (at < this.startedAt) {
      at = this.startedAt;
      phase = "starting";
    }
    const limit = phase === "starting" || phase === "needs-qr" ? STALE_STARTING_MS : STALE_MS;
    if (now - at <= limit) return;
    this.log(`heartbeat is ${Math.round((now - at) / SECOND)} s old (phase ${phase}); restarting the bot`);
    this.intent = "recycle";
    void this.terminate();
  }

  /** IPC stop, then kill after 30 s. Resolves when the child has exited. */
  private terminate(): Promise<void> {
    const child = this.child;
    if (!child) return Promise.resolve();
    if (!this.exitWaiter) {
      let resolve!: () => void;
      const promise = new Promise<void>((r) => (resolve = r));
      this.exitWaiter = { promise, resolve };
    }
    try {
      child.send({ type: "stop" } satisfies LauncherMessage);
    } catch {
      // the channel may already be closed; the kill below still applies
    }
    this.timers.clearTimeout(this.killTimer);
    this.killTimer = this.timers.setTimeout(() => {
      this.log("the bot did not stop in 30 s; killing it");
      try {
        child.kill();
      } catch {
        // already gone
      }
      // A process that survives the kill must not hold shutdown forever.
      this.killTimer = this.timers.setTimeout(() => {
        this.log("the bot did not exit after the kill; giving up waiting");
        this.exitWaiter?.resolve();
      }, STOP_AFTER_KILL_MS);
    }, STOP_GRACE_MS);
    return this.exitWaiter.promise;
  }

  private async handleMessage(child: ChildLike, m: unknown): Promise<void> {
    const msg = parseBotMessage(m);
    if (!msg) return;
    if (msg.type === "job-error") {
      try {
        this.o.onJobError?.(msg.job, msg.at);
      } catch (err) {
        this.log(`job error handler failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }
    if (msg.type === "overrides") {
      for (const w of [...this.overridesWaiters]) w(msg.items);
      return;
    }
    const req = msg;
    try {
      const status = await this.onRequest(req);
      try {
        writeUpdateStatus(this.dataDir, status);
      } catch (err) {
        this.log(`could not write update-status.json: ${err instanceof Error ? err.message : String(err)}`);
      }
      child.send({ type: "update-status", status } satisfies LauncherMessage);
    } catch (err) {
      this.log(`request ${req.type} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private clearAll(): void {
    for (const t of [this.restartTimer, this.movedTimer, this.watchTimer]) this.timers.clearTimeout(t);
    this.restartTimer = this.movedTimer = this.watchTimer = undefined;
  }
}
