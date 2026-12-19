import { spawn } from "node:child_process";
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { writePendingAlert } from "./alerts.js";
import { tarExtract, type Extract } from "./extract.js";
import type { LatestRelease, ReleaseSource } from "./github.js";
import { sha256File } from "./github.js";
import type { BotRequest, OverrideDefault, UpdateState, UpdateStatus } from "./ipc.js";
import type { LogFn } from "./log.js";
import { compareVersions, readManifest, type ReleaseManifest } from "./manifest.js";
import { readPointer, VERIFIED_FILE, versionDir, writeFileSynced, writePointer } from "./pointer.js";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
const DB_FILE = join("db", "linglot.sqlite");
const PRE_MIGRATE = /^pre-migrate-.*\.sqlite$/;
/** Heartbeat phases that count as alive in the health watch (Zalo being connected is not part of it, M27). */
const ALIVE = new Set(["running", "needs-qr", "needs-attention"]);
const KEEP_VERSIONS = 3;
export { VERIFIED_FILE };
export { tarExtract, type Extract };

/** Waits between tries of a pointer write Windows refused for a moment (about 20 s in all). */
export const POINTER_RETRY_DELAYS_MS: readonly number[] = [100, 200, 400, 800, 1600, 3200, 3200, 3200, 3200, 3200];

/** Exit code that tells the service (WinSW) to start the launcher again; the boot shim then picks the staged one. */
export const EXIT_RESTART_LAUNCHER = 75;

/** Runs `node <script> <args>` and resolves with its exit code (1 when it could not start or timed out). */
export type RunNode = (script: string, args: string[], o: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number }) => Promise<number>;

/** The parts of the Supervisor the updater uses. */
export type SupervisorPort = {
  readonly state: string;
  readonly exits: number;
  /** The version the running bot process was started with (undefined when none runs). */
  readonly runningVersion?: string | undefined;
  start(): void;
  /** True when the bot is gone, false when it survived the kill. */
  stop(): Promise<boolean>;
  pushStatus(status: UpdateStatus): void;
  requestOverrides(timeoutMs: number): Promise<OverrideDefault[] | undefined>;
  nudgeAlerts(): void;
};

export type UpdaterOptions = ReleaseSource & {
  root: string;
  /** Default `<root>/data`. */
  dataDir?: string;
  nodeExe: string;
  /** This launcher's version (its `bin/launcher/<version>` folder name), compared with `manifest.minLauncher`. */
  launcherVersion: string;
  /** Default `process.versions.node`; a release must name exactly this. */
  nodeVersion?: string;
  supervisor: SupervisorPort;
  runNode?: RunNode;
  extract?: Extract;
  log?: LogFn;
  now?: () => number;
  /** Runs just before the launcher exits 75 for a launcher swap (the daily update's Telegram line). */
  beforeRestart?: (status: UpdateStatus) => Promise<void>;
  /** Ends the launcher process (after a launcher swap, with code 75). */
  exit?: (code: number) => void;
  /** Health watch after a switch: default 5 min, checked every 5 s, heartbeat stale after 90 s. */
  watchMs?: number;
  checkMs?: number;
  staleMs?: number;
  /** How long a bot still `starting` is given before it counts as failed; default 10 min (M27). */
  startingMs?: number;
  /** How long to wait for the bot's override list; default 10 s. */
  overridesTimeoutMs?: number;
  /** Waits between retries of a refused pointer write; default `POINTER_RETRY_DELAYS_MS` (tests shorten them). */
  pointerRetryDelaysMs?: readonly number[];
  /** Writes current.txt (tests inject failures); default `writePointer(root, v)`. */
  writePointer?: (version: string) => void;
  /** Renames a version folder or database file (tests inject failures); default `renameSync`. Retried like the pointer write. */
  rename?: (from: string, to: string) => void;
};

const WINDOWS_LOCK_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);

/**
 * Runs `fn`, retrying it with growing waits while Windows refuses it for a moment because a scanner or indexer holds
 * a file (EPERM, EBUSY, EACCES; about 20 s with the default waits). Any other error, or the last refusal, is thrown.
 */
export async function retryWindowsLock<T>(fn: () => T, delays: readonly number[], log?: (line: string) => void): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return fn();
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      const wait = code !== undefined && WINDOWS_LOCK_CODES.has(code) ? delays[attempt] : undefined;
      if (wait === undefined) throw err;
      log?.(`refused for a moment (${code}), attempt ${attempt + 1}; trying again in ${wait} ms`);
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** Words for people in Vietnamese and English (the launcher has no packages, so the type lives here). */
export type Bi = { vi: string; en: string };
const bi = (vi: string, en: string): Bi => ({ vi, en });
/** A network failure in words for people (fetch's own messages are English and say little). */
const netMsg = (e: unknown): Bi =>
  e instanceof Error && (e.name === "TypeError" || e.name === "TimeoutError" || e.name === "AbortError")
    ? bi("không kết nối được với GitHub (kiểm tra mạng rồi thử lại)", "could not reach GitHub (check the network and try again)")
    : bi(msgOf(e), msgOf(e));

/** Spawns the bundled Node on a bot script with no window; output is dropped (the bot logs to its own files). */
export const spawnNode = (nodeExe: string): RunNode => (script, args, o) =>
  new Promise((resolve) => {
    let child;
    try {
      child = spawn(nodeExe, [script, ...args], { cwd: o.cwd, env: o.env, stdio: "ignore", windowsHide: true });
    } catch {
      resolve(1);
      return;
    }
    const timer = setTimeout(() => child.kill(), o.timeoutMs);
    child.on("error", () => {
      clearTimeout(timer);
      resolve(1);
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve(code ?? 1);
    });
  });

/**
 * Why a database copy must not be restored, or undefined when it is sound: missing or empty, not an SQLite file, or
 * failing SQLite's quick check (opened through Node's built-in SQLite; the file is our own temporary copy).
 */
export function checkSqliteCopy(file: string): Bi | undefined {
  const header = Buffer.alloc(16);
  try {
    if (statSync(file).size === 0) return bi("tệp rỗng", "empty file");
    const fd = openSync(file, "r");
    try {
      readSync(fd, header, 0, 16, 0);
    } finally {
      closeSync(fd);
    }
  } catch {
    return bi("không đọc được tệp", "the file cannot be read");
  }
  if (!header.equals(Buffer.from("SQLite format 3\0", "latin1"))) return bi("không phải tệp SQLite", "not an SQLite file");
  try {
    const db = new DatabaseSync(file);
    try {
      const row = db.prepare("PRAGMA quick_check").get() as { quick_check?: unknown } | undefined;
      if (row?.quick_check !== "ok") return bi(`kiểm tra SQLite báo lỗi: ${String(row?.quick_check)}`, `the SQLite check reported: ${String(row?.quick_check)}`);
    } finally {
      db.close();
    }
  } catch (err) {
    return bi(`SQLite không mở được: ${msgOf(err)}`, `SQLite could not open it: ${msgOf(err)}`);
  }
  return undefined;
}

/** A failure with a message for people (Vietnamese); anything else is reported with a generic prefix. */
class UpdateError extends Error {
  constructor(readonly message2: Bi) {
    super(message2.vi);
    this.name = "UpdateError";
  }
}

const getPath = (obj: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>((o, k) => (o !== null && typeof o === "object" && Object.hasOwn(o, k) ? (o as Record<string, unknown>)[k] : undefined), obj);

/** The parts of a status that carry over from step to step. */
type StatusExtra = { from?: string; to?: string; notesVi?: string[] };

const INTERRUPTED = bi(
  "Lần cập nhật trước bị gián đoạn (trình khởi chạy đã dừng giữa chừng); bot chạy bản đang ghi trong current.txt. Kiểm tra bot và thử lại.",
  "The last update was interrupted (the launcher stopped part-way); the bot runs the version named in current.txt. Check the bot and try again.",
);

// Same words as the bot's own refusal (@linglot/core DB_LOST_*); the launcher does not import the core.
const DB_LOST_VI = "Cơ sở dữ liệu của bot bị mất (thư mục data\\db trống), dù máy này đã từng có. Bot không tự tạo cơ sở dữ liệu mới rỗng — báo Tri để khôi phục từ bản sao lưu";
const DB_LOST_EN = "The bot's database is missing (the data\\db folder is empty) although this computer had one. The bot does not make a new empty one — tell Tri to restore it from a backup";
const UNTOUCHED = bi("cơ sở dữ liệu chưa bị thay đổi", "the database was not changed");
const NO_INFO = bi("Chưa có thông tin cập nhật", "No update information yet");

const IN_PROGRESS = new Set<UpdateState>(["checking", "downloading", "verifying", "testing", "switching", "watching"]);

/**
 * Updates the bot to the newest release and rolls it back (§7.4, M19 order): check → notes → download to
 * `versions/<v>.zip.part` → SHA-256 → `tar.exe` into `versions/<v>.partial` → manifest → rename to `versions/<v>` →
 * new bundle's `self-test` and `migrate --dry-run` → stop the bot → old bundle's `backup` → new bundle's `migrate` →
 * `current.txt` → start → 5-minute health watch. Before the switch nothing is changed but the staging files; a
 * failed migration restores the pre-migration copy; a failed watch puts the old version back (the database stays:
 * migrations are additive, M6). One operation at a time.
 */
export class Updater {
  private readonly dataDir: string;
  private readonly runNode: RunNode;
  private readonly extract: Extract;
  private readonly log: LogFn;
  private readonly now: () => number;
  private readonly nodeVersion: string;
  private status_: UpdateStatus;
  private busy = false;
  private checking: Promise<void> | undefined;
  private lastCheckAt: number | undefined;
  private readonly watchAlerted = new Set<string>();
  /** The stored status of an operation a launcher restart cut off (see resume). */
  private interrupted: UpdateStatus | undefined;

  constructor(private readonly o: UpdaterOptions) {
    this.dataDir = o.dataDir ?? join(o.root, "data");
    this.runNode = o.runNode ?? spawnNode(o.nodeExe);
    this.extract = o.extract ?? tarExtract;
    this.log = o.log ?? (() => undefined);
    this.now = o.now ?? Date.now;
    this.nodeVersion = o.nodeVersion ?? process.versions.node;
    this.status_ = this.loadStatus();
  }

  get status(): UpdateStatus {
    return { ...this.status_, rollbackTo: this.rollbackTarget() };
  }

  /** True while an update, rollback or resume runs (the daily automatic update then waits for the next day). */
  get running(): boolean {
    return this.busy;
  }

  /** Answers a bot request at once; updates, rollbacks and checks run in the background and push their status. */
  handle(m: BotRequest): UpdateStatus {
    if (m.type === "update-request") void this.runUpdate();
    else if (m.type === "rollback-request") {
      // Pressed again after that rollback finished: the bot no longer runs the version the page showed, so nothing to do.
      const runs = readPointer(this.o.root);
      if (m.from !== undefined && m.from !== runs) this.log(`rollback request from ${m.from} ignored: ${runs ?? "no version"} runs now`);
      else void this.runRollback(m.to !== undefined ? { version: m.to } : {});
    }
    else this.checkSoon();
    return this.status;
  }

  /** Updates to the newest release, or (`target`) to a version already in `versions/`. */
  async runUpdate(o: { target?: string; resumed?: boolean; auto?: boolean } = {}): Promise<UpdateStatus> {
    if (this.busy) return this.status_;
    this.busy = true;
    try {
      await this.checking; // a background check started by a status request finishes first
      return await this.update(o);
    } catch (err) {
      this.log(`update failed unexpectedly: ${msgOf(err)}`);
      this.ensureRunning();
      return this.set("failed", bi(`Cập nhật thất bại: ${msgOf(err)}. Bot vẫn chạy bản cũ.`, `The update failed: ${msgOf(err)}. The bot still runs the old version.`));
    } finally {
      this.busy = false;
    }
  }

  /** Switches to `version`, or to the newest installed version older than the running one; the database is not touched. */
  async runRollback(o: { version?: string } = {}): Promise<UpdateStatus> {
    if (this.busy) return this.status_;
    this.busy = true;
    try {
      await this.checking;
      return await this.rollback(o.version);
    } catch (err) {
      this.log(`rollback failed unexpectedly: ${msgOf(err)}`);
      this.ensureRunning();
      return this.set("failed", bi(`Quay lại bản trước thất bại: ${msgOf(err)}`, `Going back to the previous version failed: ${msgOf(err)}`));
    } finally {
      this.busy = false;
    }
  }

  /** After a launcher swap: `data/update-pending.json` names the version to finish installing. The marker is removed first, so a crash cannot loop. */
  async resumePending(): Promise<UpdateStatus | undefined> {
    const file = join(this.dataDir, "update-pending.json");
    if (!existsSync(file)) return undefined;
    let marker: { version?: unknown; stage?: unknown } = {};
    try {
      marker = JSON.parse(readFileSync(file, "utf8")) as typeof marker;
    } catch {
      // unreadable: removed below and not resumed
    }
    rmSync(file, { force: true });
    if (marker.stage !== "after-launcher-swap" || typeof marker.version !== "string" || !VERSION.test(marker.version)) {
      this.log("update-pending.json is not usable; not resuming");
      return undefined;
    }
    this.log(`resuming the update to ${marker.version} after the launcher swap`);
    return this.runUpdate({ target: marker.version, resumed: true });
  }

  /**
   * At launcher start: finish what the last launcher left. A launcher swap's marker resumes that update; a switch or
   * watch cut off after current.txt already named the new version is watched now (and rolled back if it fails); one
   * cut off before that just stays reported as interrupted (no database restore, M6).
   */
  async resume(): Promise<UpdateStatus | undefined> {
    const pending = await this.resumePending();
    if (pending) return pending;
    const s = this.interrupted;
    this.interrupted = undefined;
    if (!s || (s.state !== "switching" && s.state !== "watching") || !s.from || !s.to || s.from === s.to) return undefined;
    if (readPointer(this.o.root) !== s.to || this.busy) return undefined;
    const { from, to } = s;
    this.busy = true;
    try {
      this.log(`the last launcher stopped while switching to ${to}; watching it now`);
      const extra = { from, to, ...(s.notesVi ? { notesVi: s.notesVi } : {}) };
      const problem = await this.startAndWatch(to, extra);
      if (problem) return await this.afterFailedWatch(to, from, problem, extra);
      if (this.status_.lastUpdate?.version === to) {
        this.prune(to, from);
        return this.set("done", bi(`Đã cập nhật lên bản ${to}.`, `Updated to version ${to}.`), extra);
      }
      return this.set("rolled_back", bi(`Đã chuyển sang bản ${to}.`, `Switched to version ${to}.`), extra);
    } finally {
      this.busy = false;
    }
  }

  /** The bot reported a failed job: in the 24 h after an update that becomes a warn alert (once per job) and a rollback suggestion on the admin page. */
  onJobError(job: string, at: string): void {
    const last = this.status_.lastUpdate;
    if (!last || this.now() - Date.parse(last.at) > DAY) return;
    const key = `update-watch:${last.build}`;
    if (this.watchAlerted.has(`${key}|${job}`)) return;
    this.watchAlerted.add(`${key}|${job}`);
    this.log(`job ${job} failed at ${at}, within 24 h of the update to ${last.version}`);
    writePendingAlert(this.dataDir, {
      level: "warn", key, titleVi: "Có lỗi sau lần cập nhật gần đây",
      detailVi: `Công việc "${job}" bị lỗi trong 24 giờ đầu sau khi cập nhật lên bản ${last.version}. Nếu bot chạy không ổn, bấm “Quay lại bản trước” ở Bảng điều khiển, mục Bảo trì.`,
      titleEn: "Errors after the recent update",
      detailEn: `Job "${job}" failed within 24 hours of the update to version ${last.version}. If the bot is not working well, press “Go back to the previous version” on the dashboard, Maintenance.`,
    }, this.now());
    this.o.supervisor.nudgeAlerts();
  }

  /**
   * The supervisor saw a crash loop. Within 24 h of an update whose previous version is still on disk and good, that is
   * a failed watch: mark the new version BAD, go back, raise the critical alert. Once only: going back clears
   * lastUpdate, so a crash loop on the old version is left to the supervisor's own alert. Returns true when it acts.
   */
  onCrashLoop(): boolean {
    const last = this.status_.lastUpdate;
    if (this.busy || !last || this.now() - Date.parse(last.at) > DAY) return false;
    if (readPointer(this.o.root) !== last.version || this.isBad(last.from) || !this.installedManifest(last.from)) return false;
    this.busy = true;
    this.log(`crash loop on ${last.version} within 24 h of the update; going back to ${last.from}`);
    void this.afterFailedWatch(last.version, last.from, bi("bot dừng bất thường nhiều lần sau cập nhật", "the bot stopped unexpectedly many times after the update"), { from: last.from, to: last.version })
      .catch((err: unknown) => {
        this.log(`going back after the crash loop failed: ${msgOf(err)}`);
        this.ensureRunning();
      })
      .finally(() => (this.busy = false));
    return true;
  }

  // ---------------------------------------------------------------- update

  private async update(o: { target?: string; resumed?: boolean; auto?: boolean }): Promise<UpdateStatus> {
    if (existsSync(join(this.dataDir, "MOVED.txt"))) return this.set("failed", bi("Thư mục dữ liệu đã được chuyển sang máy khác; không cập nhật ở đây.", "The data folder has moved to another computer; no update here."));
    const from = readPointer(this.o.root);
    const fromManifest = from !== null ? this.installedManifest(from) : undefined;
    if (from === null || !fromManifest) return this.set("failed", bi("Không xác định được phiên bản đang chạy; chưa cập nhật được. Báo Tri.", "The running version cannot be determined, so nothing was updated. Tell Tri."));
    const base = { from };

    let version: string;
    let notesVi = this.status_.notesVi ?? [];
    if (o.target !== undefined) {
      version = o.target;
    } else {
      this.set("checking", bi("Đang kiểm tra bản mới", "Checking for a new version"), base);
      let rel: LatestRelease | null;
      try {
        rel = await this.o.release(fromManifest.build);
      } catch (err) {
        return this.set("failed", bi(`Không kiểm tra được bản mới: ${netMsg(err).vi}`, `Could not check for a new version: ${netMsg(err).en}`), base);
      }
      if (!rel || rel.build <= fromManifest.build) return this.set("idle", bi(`Đang dùng bản mới nhất (${from}).`, `Already on the newest version (${from}).`), base);
      // A person went back from this version: the nightly run leaves it alone until a newer one comes out.
      const hold = this.hold();
      if (o.auto && hold && rel.build <= hold.build) {
        return this.set("idle", bi(
          `Tự cập nhật bỏ qua bản ${hold.version} vì đã quay lại bản trước; bản mới hơn sẽ được cài tự động. Bấm “Cập nhật bây giờ” để cài lại bản ${hold.version}.`,
          `The automatic update skips version ${hold.version} because it was rolled back; a newer version will be installed automatically. Press “Update now” to install version ${hold.version} again.`,
        ), base);
      }
      if (rel.manifest.node !== this.nodeVersion) return this.set("failed", this.nodeMessage(rel.manifest.node), { ...base, to: rel.version, notesVi: rel.notesVi });
      version = rel.version;
      notesVi = rel.notesVi;
      this.set("downloading", bi(`Đang tải bản ${version}`, `Downloading version ${version}`), { ...base, to: version, notesVi });
      try {
        await this.fetchBundle(rel, from, { ...base, to: version, notesVi });
      } catch (err) {
        return this.set("failed", bi(
          `${err instanceof UpdateError ? err.message2.vi : `Tải bản mới thất bại: ${netMsg(err).vi}.`} Bot vẫn chạy bản ${from}.`,
          `${err instanceof UpdateError ? err.message2.en : `Downloading the new version failed: ${netMsg(err).en}.`} The bot still runs version ${from}.`,
        ), { ...base, to: version, notesVi });
      }
    }
    const to = { ...base, to: version, notesVi };
    const dir = versionDir(this.o.root, version);
    if (this.isBad(version)) return this.set("failed", bi(`Bản ${version} đã được thử trên máy này và không chạy được; chờ bản sau.`, `Version ${version} was tried on this computer and did not run; waiting for the next one.`), to);
    const m = this.installedManifest(version);
    if (!m) return this.set("failed", bi(`Bản ${version} trên máy không đầy đủ (thiếu bot.mjs hoặc manifest.json).`, `Version ${version} on this computer is incomplete (bot.mjs or manifest.json is missing).`), to);
    if (m.build <= fromManifest.build) return this.set("idle", bi(`Đang dùng bản mới nhất (${from}).`, `Already on the newest version (${from}).`), base);
    if (m.node !== this.nodeVersion) return this.set("failed", this.nodeMessage(m.node), to);
    const needsLauncher = this.launcherTooOld(m.minLauncher);
    if (needsLauncher && o.resumed) return this.set("failed", bi(`Bản ${version} cần trình khởi chạy ${m.minLauncher}, nhưng trình khởi chạy vẫn là ${this.o.launcherVersion}. Báo Tri.`, `Version ${version} needs launcher ${m.minLauncher}, but the launcher is still ${this.o.launcherVersion}. Tell Tri.`), to);

    this.set("testing", bi(`Đang thử bản ${version}`, `Testing version ${version}`), to);
    const selfTest = await this.bot(dir, ["self-test", "--data", this.dataDir]);
    if (selfTest !== 0) {
      this.markBad(version, `self-test exited with code ${selfTest}`);
      return this.set("failed", bi(`Bản ${version} không qua bước tự kiểm tra (mã ${selfTest}). Bot vẫn chạy bản ${from}.`, `Version ${version} failed its self-test (code ${selfTest}). The bot still runs version ${from}.`), to);
    }
    const dryRun = await this.bot(dir, ["migrate", "--dry-run", "--data", this.dataDir]);
    if (dryRun !== 0) {
      this.markBad(version, `migrate --dry-run exited with code ${dryRun}`);
      return this.set("failed", bi(`Bản ${version} không cập nhật được cơ sở dữ liệu trên bản sao (mã ${dryRun}). Bot vẫn chạy bản ${from}.`, `Version ${version} could not update a copy of the database (code ${dryRun}). The bot still runs version ${from}.`), to);
    }
    const note = await this.overridesNote(dir);
    if (note) {
      to.notesVi = [...notesVi, note];
      this.set("testing", bi(`Đang thử bản ${version}`, `Testing version ${version}`), to);
    }
    // The launcher is swapped only for a bundle that passed its tests.
    if (needsLauncher) return this.swapLauncher(version, dir, m, to);

    this.set("switching", bi(`Đang chuyển sang bản ${version}; bot tạm dừng vài phút`, `Switching to version ${version}; the bot pauses for a few minutes`), to);
    if (!(await this.stopBot())) return this.set("failed", bi(`Không dừng được bot cũ nên chưa cập nhật lên bản ${version}; bot cũ vẫn chạy. Báo Tri.`, `The old bot could not be stopped, so version ${version} was not installed; the old bot still runs. Tell Tri.`), to);
    // A machine whose bot never wrote a database has nothing to back up (the bot's backup would refuse).
    const backup = existsSync(join(this.dataDir, DB_FILE)) ? await this.bot(versionDir(this.o.root, from), ["backup", "--data", this.dataDir]) : 0;
    if (backup !== 0) {
      this.o.supervisor.start();
      return this.set("failed", bi(`Không sao lưu được dữ liệu trước khi cập nhật (mã ${backup}); bot chạy lại bản ${from}.`, `The data could not be backed up before the update (code ${backup}); the bot runs version ${from} again.`), to);
    }
    const before = this.preMigrateCopies();
    const migrated = await this.bot(dir, ["migrate", "--data", this.dataDir]);
    if (migrated !== 0) {
      // 2 moved, 3 locked, 4 its own copy failed, 5 the database is lost: migrate stopped before touching the database.
      const untouched = migrated === 2 || migrated === 3 || migrated === 4 || migrated === 5;
      const restored = untouched ? UNTOUCHED : await this.restoreDatabase(before);
      if (!untouched) this.markBad(version, `migrate exited with code ${migrated}`);
      this.o.supervisor.start(); // current.txt still names the old version
      if (migrated === 5) return this.set("failed", bi(`${DB_LOST_VI}. Chưa cập nhật lên bản ${version}; ${UNTOUCHED.vi}.`, `${DB_LOST_EN}. Version ${version} was not installed; ${UNTOUCHED.en}.`), to);
      return this.set("failed", bi(
        `Cập nhật cơ sở dữ liệu cho bản ${version} thất bại (mã ${migrated}); ${restored.vi}. Bot chạy lại bản ${from}. Báo Tri.`,
        `The database update for version ${version} failed (code ${migrated}); ${restored.en}. The bot runs version ${from} again. Tell Tri.`,
      ), to);
    }
    if (!(await this.pointTo(version))) {
      // The database is migrated, which the old version tolerates (migrations are additive).
      this.o.supervisor.start();
      return this.set("failed", bi(`Không ghi được con trỏ phiên bản để chuyển sang bản ${version}; bot chạy lại bản ${from}.`, `The version pointer could not be written to switch to version ${version}; the bot runs version ${from} again.`), to);
    }
    this.status_.lastUpdate = { at: new Date(this.now()).toISOString(), version, build: m.build, from };
    this.log(`switched to ${version} (build ${m.build}); watching it`);
    const problem = await this.startAndWatch(version, to);
    if (problem) return this.afterFailedWatch(version, from, problem, to);
    this.prune(version, from);
    rmSync(this.holdFile(), { force: true });
    return this.set("done", bi(`Đã cập nhật lên bản ${version}.`, `Updated to version ${version}.`), to);
  }

  /** The new version failed its health watch: mark it, put the old one back and say exactly what happened. */
  private async afterFailedWatch(version: string, from: string, problem: Bi, extra: StatusExtra): Promise<UpdateStatus> {
    this.markBad(version, problem.en);
    delete this.status_.lastUpdate;
    let back = from;
    let note = bi("", "");
    const switched = await this.switchBack(from);
    if (switched === "stop-failed") return this.set("failed", bi(`Bản ${version} chạy không ổn (${problem.vi}) nhưng không dừng được nó để quay lại bản ${from}. Báo Tri.`, `Version ${version} did not run well (${problem.en}) but could not be stopped to go back to version ${from}. Tell Tri.`), extra);
    if (switched === "pointer-failed") {
      // The pointer could not be written, but the launcher refuses a BAD version on its own: report what really runs.
      const runs = this.goodVersionRunning(version);
      if (runs === undefined) return this.noGoodVersionRunning(version, from, problem, extra);
      back = runs;
      note = this.pointerNote(runs);
    }
    writePendingAlert(this.dataDir, {
      level: "critical", key: "update-rolled-back", titleVi: "Cập nhật không thành công, đã quay lại bản cũ",
      detailVi: `Bản ${version} chạy không ổn (${problem.vi}) nên bot đã quay lại bản ${back}${note.vi}. Dữ liệu được giữ nguyên. Báo Tri.`,
      titleEn: "The update failed; the old version is back",
      detailEn: `Version ${version} did not run well (${problem.en}), so the bot went back to version ${back}${note.en}. The data is kept. Tell Tri.`,
    }, this.now());
    this.o.supervisor.nudgeAlerts();
    return this.set("rolled_back", bi(`Bản ${version} chạy không ổn (${problem.vi}); đã quay lại bản ${back}${note.vi}. Dữ liệu được giữ nguyên.`, `Version ${version} did not run well (${problem.en}); back on version ${back}${note.en}. The data is kept.`), extra);
  }

  /**
   * After a switch back whose pointer write failed: the version that runs now, when it is a good one (not `bad`, not
   * marked BAD, and the supervisor runs it), else undefined.
   */
  private goodVersionRunning(bad: string): string | undefined {
    const runs = this.o.supervisor.runningVersion;
    if (runs === undefined || runs === bad || this.isBad(runs) || this.o.supervisor.state !== "running") return undefined;
    return runs;
  }

  /** Whether current.txt already names the version that runs, or will be repaired when the launcher next starts it. */
  private pointerNote(runs: string): Bi {
    return readPointer(this.o.root) === runs
      ? bi(" (con trỏ được sửa khi khởi động)", " (the pointer is fixed at start)")
      : bi(" (con trỏ sẽ được sửa ở lần khởi động sau)", " (the pointer will be fixed at the next start)");
  }

  /** current.txt could not be pointed back and no good version runs at all (the launcher found none). Never claim a rollback. */
  private noGoodVersionRunning(version: string, from: string, problem: Bi, extra: StatusExtra): UpdateStatus {
    writePendingAlert(this.dataDir, {
      level: "critical", key: "update-no-good-version", titleVi: "Không có bản tốt nào đang chạy",
      detailVi: `Bản ${version} chạy không ổn (${problem.vi}), không ghi được con trỏ để quay lại bản ${from}, và bộ khởi chạy không tìm được bản tốt nào để chạy. Bot đang dừng. Báo Tri ngay.`,
      titleEn: "No good version is running",
      detailEn: `Version ${version} did not run well (${problem.en}), the pointer back to version ${from} could not be written, and the launcher found no good version to run. The bot is stopped. Tell Tri now.`,
    }, this.now());
    this.o.supervisor.nudgeAlerts();
    return this.set("failed", bi(`Bản ${version} chạy không ổn (${problem.vi}); không quay lại được bản ${from} và không có bản tốt nào đang chạy. Báo Tri ngay.`, `Version ${version} did not run well (${problem.en}); could not go back to version ${from} and no good version is running. Tell Tri now.`), extra);
  }

  /** Stops the bot; when it will not die, restarts it as soon as it does, raises a critical alert and returns false. */
  private async stopBot(): Promise<boolean> {
    if (await this.o.supervisor.stop()) return true;
    this.o.supervisor.start();
    writePendingAlert(this.dataDir, {
      level: "critical", key: "update-stop-failed", titleVi: "Không dừng được bot cũ",
      detailVi: "Trình cập nhật không dừng được bot đang chạy (kể cả khi buộc dừng), nên không cập nhật hay đổi phiên bản. Khởi động lại máy rồi thử lại, hoặc báo Tri.",
      titleEn: "The old bot could not be stopped",
      detailEn: "The updater could not stop the running bot (not even by force), so it did not update or switch versions. Restart the computer and try again, or tell Tri.",
    }, this.now());
    this.o.supervisor.nudgeAlerts();
    return false;
  }

  /** Stop, point back at `from`, start. False when current.txt could not be written (the bot then runs whatever it names). */
  /**
   * Stop, point back at `from`, start. "stop-failed": the bad bot would not die (it is restarted once it does, with
   * the critical "Không dừng được bot cũ" alert). "pointer-failed": current.txt could not be written; the launcher
   * then starts whatever good version it finds.
   */
  private async switchBack(from: string): Promise<"ok" | "stop-failed" | "pointer-failed"> {
    if (!(await this.stopBot())) return "stop-failed";
    const ok = await this.pointTo(from);
    this.o.supervisor.start();
    return ok ? "ok" : "pointer-failed";
  }

  /** True when `minLauncher` is above this launcher. A launcher whose version is not a release number (a development build, "dist") never swaps. */
  private launcherTooOld(minLauncher: string): boolean {
    if (!/^\d+(?:[.-]\d+)*$/.test(this.o.launcherVersion)) {
      this.log(`launcher version "${this.o.launcherVersion}" is not a release number; not swapping launchers`);
      return false;
    }
    return compareVersions(minLauncher, this.o.launcherVersion) > 0;
  }

  private nodeMessage(node: string): Bi {
    return bi(`Bản cập nhật cần Node ${node}; hãy chạy lại trình cài đặt để nâng cấp`, `The update needs Node ${node}; run the installer again to upgrade`);
  }

  /** Download, SHA-256, extract, manifest, then the one rename that makes `versions/<v>` appear. Only staging files are removed on failure. */
  private async fetchBundle(rel: LatestRelease, from: string, extra: StatusExtra): Promise<void> {
    const version = rel.version;
    if (!VERSION.test(version) || version === from) throw new UpdateError(bi(`Tên bản "${version}" không hợp lệ.`, `The version name "${version}" is not valid.`));
    const dir = versionDir(this.o.root, version);
    const existing = this.installedManifest(version);
    if (existing && existing.build === rel.build) {
      this.log(`version ${version} is already on disk; not downloading it again`);
      return;
    }
    const versions = join(this.o.root, "versions");
    const part = join(versions, `${version}.zip.part`);
    const partial = join(versions, `${version}.partial`);
    const cleanup = (): void => {
      rmSync(part, { force: true });
      rmSync(partial, { recursive: true, force: true });
    };
    cleanup();
    mkdirSync(versions, { recursive: true });
    try {
      await this.o.download(rel.assetUrl, part);
      this.set("verifying", bi(`Đang kiểm tra bản ${version}`, `Checking version ${version}`), extra);
      const expected = /\b[a-f0-9]{64}\b/i.exec(await this.o.fetchText(rel.shaUrl))?.[0]?.toLowerCase();
      if (!expected) throw new UpdateError(bi("Không đọc được mã kiểm tra SHA-256 của bản mới.", "The new version's SHA-256 checksum cannot be read."));
      const actual = await sha256File(part);
      if (actual !== expected) throw new UpdateError(bi("Mã kiểm tra SHA-256 không khớp: bản tải về bị hỏng hoặc bị thay đổi.", "The SHA-256 checksum does not match: the download is damaged or was changed."));
      await this.extract(part, partial);
      rmSync(part, { force: true });
      // The zip's checked SHA-256: the installer's repair trusts a version folder only when this file is there.
      writeFileSync(join(partial, VERIFIED_FILE), `${actual}\n`);
      let m: ReleaseManifest;
      try {
        m = readManifest(partial);
      } catch (err) {
        throw new UpdateError(bi(`Bản mới không có manifest.json đọc được (${msgOf(err)}).`, `The new version has no readable manifest.json (${msgOf(err)}).`));
      }
      if (m.version !== version || m.build !== rel.build) throw new UpdateError(bi(`manifest.json của bản mới ghi ${m.version} (build ${m.build}), không phải ${version} (build ${rel.build}).`, `The new version's manifest.json says ${m.version} (build ${m.build}), not ${version} (build ${rel.build}).`));
      if (m.node !== this.nodeVersion) throw new UpdateError(this.nodeMessage(m.node));
      if (!existsSync(join(partial, "bot.mjs"))) throw new UpdateError(bi("Bản mới thiếu tệp bot.mjs.", "The new version is missing bot.mjs."));
      rmSync(dir, { recursive: true, force: true }); // a leftover that is not this build (never the running one: checked above)
      try {
        await this.renameRetrying(partial, dir);
      } catch (err) {
        throw new UpdateError(bi(
          `Không đổi tên được thư mục của bản mới (${msgOf(err)}); thường do phần mềm diệt virus đang quét các tệp vừa giải nén. Bot vẫn chạy bản cũ; đêm sau sẽ thử lại, hoặc bấm "Cập nhật bây giờ" sau vài phút.`,
          `The new version's folder could not be renamed (${msgOf(err)}); usually antivirus software is scanning the files just extracted. The bot keeps running the old version; it tries again next night, or press "Update now" in a few minutes.`,
        ));
      }
    } catch (err) {
      cleanup();
      throw err;
    }
  }

  /** §7.5: put the bundle's launcher in `bin/launcher/<v>/`, point the shim at it, leave a marker and exit 75 so the service restarts into it. */
  private async swapLauncher(version: string, dir: string, m: ReleaseManifest, extra: StatusExtra): Promise<UpdateStatus> {
    const src = join(dir, "launcher.mjs");
    if (!existsSync(src)) return this.set("failed", bi(`Bản ${version} cần trình khởi chạy mới nhưng không kèm launcher.mjs. Báo Tri.`, `Version ${version} needs a new launcher but does not include launcher.mjs. Tell Tri.`), extra);
    if (!(await this.stopBot())) return this.set("failed", bi(`Không dừng được bot cũ nên chưa cập nhật trình khởi chạy; bot cũ vẫn chạy. Báo Tri.`, `The old bot could not be stopped, so the launcher was not updated; the old bot still runs. Tell Tri.`), extra);
    const name = VERSION.test(m.minLauncher) ? m.minLauncher : version;
    const bin = join(this.o.root, "bin", "launcher");
    const target = join(bin, name);
    mkdirSync(target, { recursive: true });
    copyFileSync(src, join(target, "launcher.mjs.tmp"));
    renameSync(join(target, "launcher.mjs.tmp"), join(target, "launcher.mjs"));
    // Pointer first: if the launcher dies before the marker is written, nothing resumes and nothing is half done.
    writePointer(bin, name, undefined, join(bin, "current.txt"));
    const marker = join(this.dataDir, "update-pending.json");
    mkdirSync(this.dataDir, { recursive: true });
    writeFileSynced(`${marker}.tmp`, JSON.stringify({ version, stage: "after-launcher-swap" }));
    renameSync(`${marker}.tmp`, marker);
    const status = this.set("switching", bi(`Đang cập nhật trình khởi chạy lên bản ${name}; việc cập nhật sẽ tự tiếp tục sau khi khởi động lại.`, `Updating the launcher to version ${name}; the update carries on by itself after the restart.`), extra);
    this.log(`launcher ${this.o.launcherVersion} is older than ${m.minLauncher}; staged launcher ${name} and exiting with code ${EXIT_RESTART_LAUNCHER}`);
    try {
      await this.o.beforeRestart?.(status);
    } catch (err) {
      this.log(`beforeRestart failed: ${msgOf(err)}`);
    }
    this.o.exit?.(EXIT_RESTART_LAUNCHER);
    return status;
  }

  // ---------------------------------------------------------------- rollback

  private async rollback(chosen: string | undefined): Promise<UpdateStatus> {
    if (existsSync(join(this.dataDir, "MOVED.txt"))) return this.set("failed", bi("Thư mục dữ liệu đã được chuyển sang máy khác; không đổi phiên bản ở đây.", "The data folder has moved to another computer; no version change here."));
    const from = readPointer(this.o.root);
    const fromManifest = from !== null ? this.installedManifest(from) : undefined;
    if (from === null || !fromManifest) return this.set("failed", bi("Không xác định được phiên bản đang chạy; chưa quay lại được. Báo Tri.", "The running version cannot be determined, so nothing was changed. Tell Tri."));
    let target: string | undefined;
    if (chosen !== undefined) {
      const m = VERSION.test(chosen) && chosen !== from && !this.isBad(chosen) ? this.installedManifest(chosen) : undefined;
      if (m && m.node === this.nodeVersion) target = chosen;
    } else {
      target = this.rollbackTarget() || undefined;
    }
    if (target === undefined) return this.set("failed", chosen !== undefined ? bi(`Không dùng được bản ${chosen} trên máy này.`, `Version ${chosen} cannot be used on this computer.`) : bi("Không có bản cũ hơn trên máy để quay lại.", "There is no older version on this computer to go back to."), { from });
    const extra = { from, to: target };
    this.set("switching", bi(`Đang quay lại bản ${target}; bot tạm dừng vài phút`, `Going back to version ${target}; the bot pauses for a few minutes`), extra);
    if (!(await this.stopBot())) return this.set("failed", bi(`Không dừng được bot nên chưa quay lại bản ${target}; bot vẫn chạy bản ${from}. Báo Tri.`, `The bot could not be stopped, so it did not go back to version ${target}; it still runs version ${from}. Tell Tri.`), extra);
    if (!(await this.pointTo(target))) {
      this.o.supervisor.start();
      return this.set("failed", bi(`Không ghi được con trỏ phiên bản nên chưa quay lại bản ${target}; bot chạy lại bản ${from}.`, `The version pointer could not be written, so it did not go back to version ${target}; the bot runs version ${from} again.`), extra);
    }
    const problem = await this.startAndWatch(target, extra);
    if (problem) {
      this.markBad(target, problem.en);
      const switched = await this.switchBack(from);
      if (switched === "stop-failed") return this.set("failed", bi(`Bản ${target} chạy không ổn (${problem.vi}) nhưng không dừng được nó để trở lại bản ${from}. Báo Tri.`, `Version ${target} did not run well (${problem.en}) but could not be stopped to return to version ${from}. Tell Tri.`), extra);
      if (switched === "pointer-failed") {
        const runs = this.goodVersionRunning(target);
        if (runs === undefined) return this.noGoodVersionRunning(target, from, problem, extra);
        return this.set("failed", bi(`Bản ${target} chạy không ổn (${problem.vi}); đã trở lại bản ${runs}${this.pointerNote(runs).vi}.`, `Version ${target} did not run well (${problem.en}); back on version ${runs}${this.pointerNote(runs).en}.`), extra);
      }
      return this.set("failed", bi(`Bản ${target} chạy không ổn (${problem.vi}); đã trở lại bản ${from}.`, `Version ${target} did not run well (${problem.en}); back on version ${from}.`), extra);
    }
    delete this.status_.lastUpdate;
    // Undoable both ways: the nightly run skips the version left until a newer one comes out; "Cập nhật bây giờ" reinstalls it.
    // A second rollback in a row keeps the highest build held, so the first version left is still skipped.
    const before = this.hold();
    const held = before && before.build > fromManifest.build ? before : { version: from, build: fromManifest.build };
    try {
      writeFileSynced(this.holdFile(), JSON.stringify(held));
    } catch (err) {
      this.log(`could not write update-hold.json: ${msgOf(err)}`);
    }
    return this.set("rolled_back", bi(
      `Đã quay lại bản ${target}. Tự cập nhật sẽ bỏ qua bản ${from} cho tới khi có bản mới hơn; bấm “Cập nhật bây giờ” để cài lại bản ${from}.`,
      `Back on version ${target}. The automatic update skips version ${from} until a newer one comes out; press “Update now” to install version ${from} again.`,
    ), extra);
  }

  private holdFile(): string {
    return join(this.dataDir, "update-hold.json");
  }

  /** The version a person rolled back from (`data/update-hold.json`), if any. */
  private hold(): { version: string; build: number } | undefined {
    try {
      const h = JSON.parse(readFileSync(this.holdFile(), "utf8")) as { version?: unknown; build?: unknown };
      return typeof h.version === "string" && typeof h.build === "number" ? { version: h.version, build: h.build } : undefined;
    } catch {
      return undefined;
    }
  }

  /** Where a rollback would go now: the newest good installed version older than the running one. */
  private rollbackTarget(): string {
    const from = readPointer(this.o.root);
    const m = from !== null ? this.installedManifest(from) : undefined;
    if (from === null || !m) return "";
    return this.installed()
      .filter((x) => x.version !== from && x.manifest.build < m.build && x.manifest.node === this.nodeVersion)
      .sort((a, b) => b.manifest.build - a.manifest.build)[0]?.version ?? "";
  }

  // ---------------------------------------------------------------- shared steps

  /** Starts the bot (on whatever current.txt names) and watches it; returns what was wrong, or undefined when healthy. */
  private async startAndWatch(version: string, extra: StatusExtra): Promise<Bi | undefined> {
    const exits = this.o.supervisor.exits;
    const startedAt = this.now();
    this.o.supervisor.start();
    const watchMs = this.o.watchMs ?? 5 * MINUTE;
    this.set("watching", bi(`Đang theo dõi bản ${version} trong ${Math.max(1, Math.round(watchMs / MINUTE))} phút`, `Watching version ${version} for ${Math.max(1, Math.round(watchMs / MINUTE))} minutes`), extra);
    const checkMs = this.o.checkMs ?? 5 * SECOND;
    const staleMs = this.o.staleMs ?? 90 * SECOND;
    // M27: a bot that is still starting (migrations, loading) gets 10 minutes, and need not beat meanwhile.
    const startingMs = this.o.startingMs ?? 10 * MINUTE;
    let lastBeat: number | undefined;
    let phase: string | undefined;
    for (;;) {
      await new Promise((r) => setTimeout(r, checkMs));
      const t = this.now();
      if (this.o.supervisor.exits !== exits || this.o.supervisor.state !== "running") return bi("bot dừng bất thường", "the bot stopped unexpectedly");
      const hb = this.readHealth();
      if (hb && hb.at >= startedAt) {
        lastBeat = hb.at;
        phase = hb.phase;
        if (phase === "failed") return bi(hb.reasonVi ?? "bot không khởi động được", hb.reasonEn ?? hb.reasonVi ?? "the bot could not start");
        if (hb.failed.length > 0) return bi(`tính năng ${hb.failed.join(", ")} không nạp được`, `feature ${hb.failed.join(", ")} did not load`);
      }
      const starting = phase === undefined || phase === "starting";
      if (starting && t - startedAt >= startingMs) return bi(`bot vẫn đang khởi động sau ${Math.round(startingMs / SECOND)} giây`, `the bot was still starting after ${Math.round(startingMs / SECOND)} seconds`);
      if (!starting && t - (lastBeat ?? startedAt) > staleMs) return bi("bot không còn báo nhịp", "the bot stopped sending its heartbeat");
      if (t - startedAt >= watchMs && !starting) {
        if (!ALIVE.has(phase!)) return bi(`bot chưa chạy được (trạng thái ${phase})`, `the bot is not running yet (state ${phase})`);
        return undefined;
      }
    }
  }

  private readHealth(): { at: number; phase: string; failed: string[]; reasonVi?: string; reasonEn?: string } | undefined {
    try {
      const h = JSON.parse(readFileSync(join(this.dataDir, "health.json"), "utf8")) as { at?: unknown; phase?: unknown; features?: { failed?: unknown }; reasonVi?: unknown; reasonEn?: unknown };
      const at = typeof h.at === "string" ? Date.parse(h.at) : Number.NaN;
      if (Number.isNaN(at) || typeof h.phase !== "string") return undefined;
      const failed = Array.isArray(h.features?.failed) ? (h.features.failed as { id?: unknown }[]).map((f) => (typeof f?.id === "string" ? f.id : "?")) : [];
      return { at, phase: h.phase, failed, ...(typeof h.reasonVi === "string" ? { reasonVi: h.reasonVi } : {}), ...(typeof h.reasonEn === "string" ? { reasonEn: h.reasonEn } : {}) };
    } catch {
      return undefined; // missing, or caught half-written
    }
  }

  private bot(dir: string, args: string[]): Promise<number> {
    this.log(`running ${dir.split(/[\\/]/).pop() ?? dir}/bot.mjs ${args[0]}${args.includes("--dry-run") ? " --dry-run" : ""}`);
    return this.runNode(join(dir, "bot.mjs"), args, {
      cwd: dir, timeoutMs: 15 * MINUTE,
      env: { ...process.env, LINGLOT_ROOT: this.o.root, LINGLOT_DATA: this.dataDir },
    }).then((code) => {
      if (code !== 0) this.log(`bot.mjs ${args[0]} exited with code ${code}`);
      return code;
    });
  }

  /** "Thay đổi mặc định đang bị ghi đè…" when the new bundle's `assets/defaults.json` changes a default this machine overrides. */
  private async overridesNote(dir: string): Promise<string | undefined> {
    const file = join(dir, "assets", "defaults.json");
    if (!existsSync(file)) return undefined;
    let defaults: unknown;
    try {
      defaults = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      return undefined;
    }
    const items = await this.o.supervisor.requestOverrides(this.o.overridesTimeoutMs ?? 10 * SECOND);
    if (!items) return undefined;
    const changed = new Set<string>();
    for (const i of items) {
      const next = getPath(getPath(defaults, i.scope), i.path);
      if (next !== undefined && JSON.stringify(next) !== JSON.stringify(i.default)) changed.add(`${i.scope}.${i.path}`);
    }
    // The same markers as a release body, so the dashboard shows each reader one language.
    return changed.size > 0 ? `<!-- vi -->\nThay đổi mặc định đang bị ghi đè trên máy này: ${[...changed].join(", ")}\n<!-- en -->\nChanged defaults that this computer overrides: ${[...changed].join(", ")}` : undefined;
  }

  private preMigrateCopies(): Set<string> {
    try {
      return new Set(readdirSync(join(this.dataDir, "backups")).filter((n) => PRE_MIGRATE.test(n)));
    } catch {
      return new Set();
    }
  }

  /**
   * Puts back the copy `migrate` made before it changed anything (with the bot stopped): copy to a temporary file,
   * remove `-wal`/`-shm`, rename over the database (core's restoreDatabaseFile). Returns what happened, for people.
   */
  private async restoreDatabase(before: Set<string>): Promise<Bi> {
    const fresh = [...this.preMigrateCopies()].filter((n) => !before.has(n)).sort();
    const copy = fresh[fresh.length - 1];
    if (copy === undefined) return UNTOUCHED;
    const db = join(this.dataDir, DB_FILE);
    const temp = `${db}.restore-tmp`;
    const refuse = (why: Bi): Bi => {
      for (const f of [temp, `${temp}-wal`, `${temp}-shm`]) rmSync(f, { force: true });
      this.log(`not restoring the database from backups/${copy}: ${why.en}`);
      writePendingAlert(this.dataDir, {
        level: "critical", key: "update-restore-refused", titleVi: "Không khôi phục được cơ sở dữ liệu sau lần cập nhật lỗi",
        detailVi: `Bản sao trước khi cập nhật (backups\\${copy}) không dùng được (${why.vi}), nên cơ sở dữ liệu hiện tại được giữ nguyên. Báo Tri.`,
        titleEn: "The database could not be restored after the failed update",
        detailEn: `The copy taken before the update (backups\\${copy}) cannot be used (${why.en}), so the current database is kept. Tell Tri.`,
      }, this.now());
      return bi(
        `CHƯA khôi phục cơ sở dữ liệu vì bản sao trước khi cập nhật không dùng được (${why.vi}); dữ liệu hiện tại được giữ nguyên`,
        `the database was NOT restored because the copy taken before the update cannot be used (${why.en}); the current data is kept`,
      );
    };
    try {
      copyFileSync(join(this.dataDir, "backups", copy), temp);
    } catch (err) {
      return refuse(bi(`không chép được: ${msgOf(err)}`, `could not copy it: ${msgOf(err)}`));
    }
    const problem = checkSqliteCopy(temp);
    if (problem) return refuse(problem);
    // Move the live files aside, put the copy in, and move them back if that fails.
    const live = [db, `${db}-wal`, `${db}-shm`];
    const aside = (f: string): string => `${f}.before-restore`;
    const moved: string[] = [];
    try {
      for (const f of live) {
        if (!existsSync(f)) continue;
        rmSync(aside(f), { force: true });
        await this.renameRetrying(f, aside(f));
        moved.push(f);
      }
      await this.renameRetrying(temp, db);
    } catch (err) {
      for (const f of moved.reverse()) {
        try {
          rmSync(f, { force: true });
          await this.renameRetrying(aside(f), f);
        } catch {
          // reported below
        }
      }
      return refuse(bi(`không thay được tệp: ${msgOf(err)}`, `could not replace the file: ${msgOf(err)}`));
    }
    this.log(`database restored from backups/${copy}; the replaced files are kept as *.before-restore`);
    return bi("đã khôi phục cơ sở dữ liệu từ bản sao trước khi cập nhật", "the database was restored from the copy taken before the update");
  }

  /**
   * Writes current.txt. Windows refuses a rename for a moment while a scanner or indexer holds the file (EPERM,
   * EBUSY, EACCES): those are retried with growing waits for about 20 s. Any other error is tried 3 times, 200 ms apart.
   */
  private async pointTo(version: string): Promise<boolean> {
    const write = this.o.writePointer ?? ((v: string) => writePointer(this.o.root, v));
    const delays = this.o.pointerRetryDelaysMs ?? POINTER_RETRY_DELAYS_MS;
    let other = 0;
    for (let attempt = 1; ; attempt++) {
      try {
        write(version);
        return true;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        const transient = code === "EPERM" || code === "EBUSY" || code === "EACCES";
        this.log(`could not write current.txt (${version}), attempt ${attempt}${code ? ` (${code})` : ""}: ${msgOf(err)}`);
        if (!transient) other++;
        const wait = transient ? delays[attempt - 1] : other < 3 ? 200 : undefined;
        if (wait === undefined) return false;
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  }

  /** A rename Windows may refuse for a moment while antivirus scans the files (retried like the pointer write). */
  private renameRetrying(from: string, to: string): Promise<void> {
    const rename = this.o.rename ?? renameSync;
    return retryWindowsLock(() => rename(from, to), this.o.pointerRetryDelaysMs ?? POINTER_RETRY_DELAYS_MS, (l) => this.log(`rename ${from}: ${l}`));
  }

  private isBad(version: string): boolean {
    return existsSync(join(versionDir(this.o.root, version), "BAD"));
  }

  /** `versions/<v>/BAD`: this version failed here; rollback, pointer recovery and updates never pick it again. */
  private markBad(version: string, why: string): void {
    try {
      writeFileSync(join(versionDir(this.o.root, version), "BAD"), `${new Date(this.now()).toISOString()} ${why}\n`, "utf8");
    } catch (err) {
      this.log(`could not mark ${version} as bad: ${msgOf(err)}`);
    }
  }

  /** After an unexpected error: whatever happened, a bot must be running again. */
  private ensureRunning(): void {
    if (this.o.supervisor.state === "stopped") this.o.supervisor.start();
  }

  private installedManifest(version: string): ReleaseManifest | undefined {
    const dir = versionDir(this.o.root, version);
    if (!existsSync(join(dir, "bot.mjs"))) return undefined;
    try {
      return readManifest(dir);
    } catch {
      return undefined;
    }
  }

  /** Installed versions with a manifest; versions marked BAD only when asked (for pruning). Never `.partial` folders. */
  private installed(withBad = false): { version: string; manifest: ReleaseManifest }[] {
    let names: string[];
    try {
      names = readdirSync(join(this.o.root, "versions"), { withFileTypes: true })
        .filter((e) => e.isDirectory() && VERSION.test(e.name) && !e.name.endsWith(".partial") && (withBad || !this.isBad(e.name)))
        .map((e) => e.name);
    } catch {
      return [];
    }
    return names.flatMap((version) => {
      const manifest = this.installedManifest(version);
      return manifest ? [{ version, manifest }] : [];
    });
  }

  /** Keeps the 3 newest good versions (by build) plus the running and the previous one; BAD ones go; folders without a manifest are left alone. */
  private prune(running: string, previous: string): void {
    const all = this.installed(true).sort((a, b) => b.manifest.build - a.manifest.build);
    const good = all.filter((x) => !this.isBad(x.version));
    const keep = new Set([...good.slice(0, KEEP_VERSIONS).map((x) => x.version), running, previous]);
    for (const x of all) {
      if (keep.has(x.version)) continue;
      try {
        rmSync(versionDir(this.o.root, x.version), { recursive: true, force: true });
        this.log(`removed old version ${x.version}`);
      } catch (err) {
        this.log(`could not remove old version ${x.version}: ${msgOf(err)}`);
      }
    }
  }

  // ---------------------------------------------------------------- status

  /** A status request: check GitHub in the background (at most every 10 min), so the admin page can show the notes before asking. */
  private checkSoon(): void {
    const now = this.now();
    if (this.busy || this.checking || (this.lastCheckAt !== undefined && now - this.lastCheckAt < 10 * MINUTE)) return;
    // Keep a recent failure or rollback on screen rather than replacing it with "no update".
    if ((this.status_.state === "failed" || this.status_.state === "rolled_back") && now - Date.parse(this.status_.at) < DAY) return;
    this.lastCheckAt = now;
    this.checking = this.check().finally(() => (this.checking = undefined));
  }

  private async check(): Promise<void> {
    const from = readPointer(this.o.root);
    const m = from !== null ? this.installedManifest(from) : undefined;
    if (from === null || !m) return;
    try {
      const rel = await this.o.release(m.build);
      if (rel && rel.build > m.build) {
        const node = rel.manifest.node === this.nodeVersion ? bi("", "") : bi(` ${this.nodeMessage(rel.manifest.node).vi}.`, ` ${this.nodeMessage(rel.manifest.node).en}.`);
        this.set("idle", bi(`Có bản mới ${rel.version}.${node.vi}`, `A new version is available: ${rel.version}.${node.en}`), { from, to: rel.version, notesVi: rel.notesVi });
      } else {
        this.set("idle", bi(`Đang dùng bản mới nhất (${from}).`, `Already on the newest version (${from}).`), { from });
      }
    } catch (err) {
      this.log(`update check failed: ${msgOf(err)}`);
      this.set("idle", bi(`Không kiểm tra được bản mới: ${netMsg(err).vi}`, `Could not check for a new version: ${netMsg(err).en}`), { from });
    }
  }

  private set(state: UpdateState, message: Bi, extra: StatusExtra = {}): UpdateStatus {
    const lastUpdate = this.status_.lastUpdate;
    this.status_ = {
      state, messageVi: message.vi, messageEn: message.en, at: new Date(this.now()).toISOString(),
      ...(extra.from !== undefined ? { from: extra.from } : {}),
      ...(extra.to !== undefined ? { to: extra.to } : {}),
      ...(extra.notesVi !== undefined && extra.notesVi.length > 0 ? { notesVi: extra.notesVi } : {}),
      ...(lastUpdate ? { lastUpdate } : {}),
      rollbackTo: this.rollbackTarget(),
    };
    this.log(`update ${state}: ${message.en}`);
    this.o.supervisor.pushStatus(this.status_);
    return this.status_;
  }

  /** `data/update-status.json` from the last run; an operation that was cut off by a launcher restart is reported as failed. */
  private loadStatus(): UpdateStatus {
    const at = new Date(this.now()).toISOString();
    try {
      const s = JSON.parse(readFileSync(join(this.dataDir, "update-status.json"), "utf8")) as UpdateStatus;
      if (typeof s.state !== "string" || typeof s.messageVi !== "string") throw new Error("malformed");
      const resuming = existsSync(join(this.dataDir, "update-pending.json"));
      if (IN_PROGRESS.has(s.state) && !resuming) {
        this.interrupted = s;
        return { ...s, state: "failed", messageVi: INTERRUPTED.vi, messageEn: INTERRUPTED.en, at };
      }
      return s;
    } catch {
      return { state: "idle", messageVi: NO_INFO.vi, messageEn: NO_INFO.en, at };
    }
  }
}
