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
};

const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
/** A network failure in words for people (fetch's own messages are English and say little). */
const netMsg = (e: unknown): string =>
  e instanceof Error && (e.name === "TypeError" || e.name === "TimeoutError" || e.name === "AbortError") ? "không kết nối được với GitHub (kiểm tra mạng rồi thử lại)" : msgOf(e);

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
export function checkSqliteCopy(file: string): string | undefined {
  const header = Buffer.alloc(16);
  try {
    if (statSync(file).size === 0) return "tệp rỗng";
    const fd = openSync(file, "r");
    try {
      readSync(fd, header, 0, 16, 0);
    } finally {
      closeSync(fd);
    }
  } catch {
    return "không đọc được tệp";
  }
  if (!header.equals(Buffer.from("SQLite format 3\0", "latin1"))) return "không phải tệp SQLite";
  try {
    const db = new DatabaseSync(file);
    try {
      const row = db.prepare("PRAGMA quick_check").get() as { quick_check?: unknown } | undefined;
      if (row?.quick_check !== "ok") return `kiểm tra SQLite báo lỗi: ${String(row?.quick_check)}`;
    } finally {
      db.close();
    }
  } catch (err) {
    return `SQLite không mở được: ${msgOf(err)}`;
  }
  return undefined;
}

/** A failure with a message for people (Vietnamese); anything else is reported with a generic prefix. */
class UpdateError extends Error {
  constructor(readonly messageVi: string) {
    super(messageVi);
    this.name = "UpdateError";
  }
}

const getPath = (obj: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>((o, k) => (o !== null && typeof o === "object" && Object.hasOwn(o, k) ? (o as Record<string, unknown>)[k] : undefined), obj);

/** The parts of a status that carry over from step to step. */
type StatusExtra = { from?: string; to?: string; notesVi?: string[] };

const INTERRUPTED_VI = "Lần cập nhật trước bị gián đoạn (trình khởi chạy đã dừng giữa chừng); bot chạy bản đang ghi trong current.txt. Kiểm tra bot và thử lại.";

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
    return this.status_;
  }

  /** True while an update, rollback or resume runs (the daily automatic update then waits for the next day). */
  get running(): boolean {
    return this.busy;
  }

  /** Answers a bot request at once; updates, rollbacks and checks run in the background and push their status. */
  handle(m: BotRequest): UpdateStatus {
    if (m.type === "update-request") void this.runUpdate();
    else if (m.type === "rollback-request") void this.runRollback();
    else this.checkSoon();
    return this.status_;
  }

  /** Updates to the newest release, or (`target`) to a version already in `versions/`. */
  async runUpdate(o: { target?: string; resumed?: boolean } = {}): Promise<UpdateStatus> {
    if (this.busy) return this.status_;
    this.busy = true;
    try {
      await this.checking; // a background check started by a status request finishes first
      return await this.update(o);
    } catch (err) {
      this.log(`update failed unexpectedly: ${msgOf(err)}`);
      this.ensureRunning();
      return this.set("failed", `Cập nhật thất bại: ${msgOf(err)}. Bot vẫn chạy bản cũ.`);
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
      return this.set("failed", `Quay lại bản trước thất bại: ${msgOf(err)}`);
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
        return this.set("done", `Đã cập nhật lên bản ${to}.`, extra);
      }
      return this.set("rolled_back", `Đã chuyển sang bản ${to}.`, extra);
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

  // ---------------------------------------------------------------- update

  private async update(o: { target?: string; resumed?: boolean }): Promise<UpdateStatus> {
    if (existsSync(join(this.dataDir, "MOVED.txt"))) return this.set("failed", "Thư mục dữ liệu đã được chuyển sang máy khác; không cập nhật ở đây.");
    const from = readPointer(this.o.root);
    const fromManifest = from !== null ? this.installedManifest(from) : undefined;
    if (from === null || !fromManifest) return this.set("failed", "Không xác định được phiên bản đang chạy; chưa cập nhật được. Báo Tri.");
    const base = { from };

    let version: string;
    let notesVi = this.status_.notesVi ?? [];
    if (o.target !== undefined) {
      version = o.target;
    } else {
      this.set("checking", "Đang kiểm tra bản mới", base);
      let rel: LatestRelease | null;
      try {
        rel = await this.o.release(fromManifest.build);
      } catch (err) {
        return this.set("failed", `Không kiểm tra được bản mới: ${netMsg(err)}`, base);
      }
      if (!rel || rel.build <= fromManifest.build) return this.set("idle", `Đang dùng bản mới nhất (${from}).`, base);
      if (rel.manifest.node !== this.nodeVersion) return this.set("failed", this.nodeMessage(rel.manifest.node), { ...base, to: rel.version, notesVi: rel.notesVi });
      version = rel.version;
      notesVi = rel.notesVi;
      this.set("downloading", `Đang tải bản ${version}`, { ...base, to: version, notesVi });
      try {
        await this.fetchBundle(rel, from, { ...base, to: version, notesVi });
      } catch (err) {
        return this.set("failed", `${err instanceof UpdateError ? err.messageVi : `Tải bản mới thất bại: ${netMsg(err)}.`} Bot vẫn chạy bản ${from}.`, { ...base, to: version, notesVi });
      }
    }
    const to = { ...base, to: version, notesVi };
    const dir = versionDir(this.o.root, version);
    if (this.isBad(version)) return this.set("failed", `Bản ${version} đã được thử trên máy này và không chạy được; chờ bản sau.`, to);
    const m = this.installedManifest(version);
    if (!m) return this.set("failed", `Bản ${version} trên máy không đầy đủ (thiếu bot.mjs hoặc manifest.json).`, to);
    if (m.build <= fromManifest.build) return this.set("idle", `Đang dùng bản mới nhất (${from}).`, base);
    if (m.node !== this.nodeVersion) return this.set("failed", this.nodeMessage(m.node), to);
    const needsLauncher = this.launcherTooOld(m.minLauncher);
    if (needsLauncher && o.resumed) return this.set("failed", `Bản ${version} cần trình khởi chạy ${m.minLauncher}, nhưng trình khởi chạy vẫn là ${this.o.launcherVersion}. Báo Tri.`, to);

    this.set("testing", `Đang thử bản ${version}`, to);
    const selfTest = await this.bot(dir, ["self-test", "--data", this.dataDir]);
    if (selfTest !== 0) {
      this.markBad(version, `self-test exited with code ${selfTest}`);
      return this.set("failed", `Bản ${version} không qua bước tự kiểm tra (mã ${selfTest}). Bot vẫn chạy bản ${from}.`, to);
    }
    const dryRun = await this.bot(dir, ["migrate", "--dry-run", "--data", this.dataDir]);
    if (dryRun !== 0) {
      this.markBad(version, `migrate --dry-run exited with code ${dryRun}`);
      return this.set("failed", `Bản ${version} không cập nhật được cơ sở dữ liệu trên bản sao (mã ${dryRun}). Bot vẫn chạy bản ${from}.`, to);
    }
    const note = await this.overridesNote(dir);
    if (note) {
      to.notesVi = [...notesVi, note];
      this.set("testing", `Đang thử bản ${version}`, to);
    }
    // The launcher is swapped only for a bundle that passed its tests.
    if (needsLauncher) return this.swapLauncher(version, dir, m, to);

    this.set("switching", `Đang chuyển sang bản ${version}; bot tạm dừng vài phút`, to);
    if (!(await this.stopBot())) return this.set("failed", `Không dừng được bot cũ nên chưa cập nhật lên bản ${version}; bot cũ vẫn chạy. Báo Tri.`, to);
    // A machine whose bot never wrote a database has nothing to back up (the bot's backup would refuse).
    const backup = existsSync(join(this.dataDir, DB_FILE)) ? await this.bot(versionDir(this.o.root, from), ["backup", "--data", this.dataDir]) : 0;
    if (backup !== 0) {
      this.o.supervisor.start();
      return this.set("failed", `Không sao lưu được dữ liệu trước khi cập nhật (mã ${backup}); bot chạy lại bản ${from}.`, to);
    }
    const before = this.preMigrateCopies();
    const migrated = await this.bot(dir, ["migrate", "--data", this.dataDir]);
    if (migrated !== 0) {
      // 2 moved, 3 locked, 4 its own copy failed: migrate stopped before touching the database.
      const untouched = migrated === 2 || migrated === 3 || migrated === 4;
      const restored = untouched ? "cơ sở dữ liệu chưa bị thay đổi" : this.restoreDatabase(before);
      if (!untouched) this.markBad(version, `migrate exited with code ${migrated}`);
      this.o.supervisor.start(); // current.txt still names the old version
      return this.set("failed", `Cập nhật cơ sở dữ liệu cho bản ${version} thất bại (mã ${migrated}); ${restored}. Bot chạy lại bản ${from}. Báo Tri.`, to);
    }
    if (!(await this.pointTo(version))) {
      // The database is migrated, which the old version tolerates (migrations are additive).
      this.o.supervisor.start();
      return this.set("failed", `Không ghi được con trỏ phiên bản để chuyển sang bản ${version}; bot chạy lại bản ${from}.`, to);
    }
    this.status_.lastUpdate = { at: new Date(this.now()).toISOString(), version, build: m.build, from };
    this.log(`switched to ${version} (build ${m.build}); watching it`);
    const problem = await this.startAndWatch(version, to);
    if (problem) return this.afterFailedWatch(version, from, problem, to);
    this.prune(version, from);
    return this.set("done", `Đã cập nhật lên bản ${version}.`, to);
  }

  /** The new version failed its health watch: mark it, put the old one back and say exactly what happened. */
  private async afterFailedWatch(version: string, from: string, problem: string, extra: StatusExtra): Promise<UpdateStatus> {
    this.markBad(version, problem);
    delete this.status_.lastUpdate;
    let back = from;
    let note = "";
    const switched = await this.switchBack(from);
    if (switched === "stop-failed") return this.set("failed", `Bản ${version} chạy không ổn (${problem}) nhưng không dừng được nó để quay lại bản ${from}. Báo Tri.`, extra);
    if (switched === "pointer-failed") {
      // The pointer could not be written, but the launcher refuses a BAD version on its own: report what really runs.
      const runs = this.goodVersionRunning(version);
      if (runs === undefined) return this.noGoodVersionRunning(version, from, problem, extra);
      back = runs;
      note = this.pointerNote(runs);
    }
    writePendingAlert(this.dataDir, {
      level: "critical", key: "update-rolled-back", titleVi: "Cập nhật không thành công, đã quay lại bản cũ",
      detailVi: `Bản ${version} chạy không ổn (${problem}) nên bot đã quay lại bản ${back}${note}. Dữ liệu được giữ nguyên. Báo Tri.`,
      titleEn: "The update failed; the old version is back",
      detailEn: `Version ${version} did not run well (${problem}), so the bot went back to version ${back}. The data is kept. Tell Tri.`,
    }, this.now());
    this.o.supervisor.nudgeAlerts();
    return this.set("rolled_back", `Bản ${version} chạy không ổn (${problem}); đã quay lại bản ${back}${note}. Dữ liệu được giữ nguyên.`, extra);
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
  private pointerNote(runs: string): string {
    return readPointer(this.o.root) === runs ? " (con trỏ được sửa khi khởi động)" : " (con trỏ sẽ được sửa ở lần khởi động sau)";
  }

  /** current.txt could not be pointed back and no good version runs at all (the launcher found none). Never claim a rollback. */
  private noGoodVersionRunning(version: string, from: string, problem: string, extra: StatusExtra): UpdateStatus {
    writePendingAlert(this.dataDir, {
      level: "critical", key: "update-no-good-version", titleVi: "Không có bản tốt nào đang chạy",
      detailVi: `Bản ${version} chạy không ổn (${problem}), không ghi được con trỏ để quay lại bản ${from}, và bộ khởi chạy không tìm được bản tốt nào để chạy. Bot đang dừng. Báo Tri ngay.`,
      titleEn: "No good version is running",
      detailEn: `Version ${version} did not run well (${problem}), the pointer back to version ${from} could not be written, and the launcher found no good version to run. The bot is stopped. Tell Tri now.`,
    }, this.now());
    this.o.supervisor.nudgeAlerts();
    return this.set("failed", `Bản ${version} chạy không ổn (${problem}); không quay lại được bản ${from} và không có bản tốt nào đang chạy. Báo Tri ngay.`, extra);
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

  private nodeMessage(node: string): string {
    return `Bản cập nhật cần Node ${node}; hãy chạy lại trình cài đặt để nâng cấp`;
  }

  /** Download, SHA-256, extract, manifest, then the one rename that makes `versions/<v>` appear. Only staging files are removed on failure. */
  private async fetchBundle(rel: LatestRelease, from: string, extra: StatusExtra): Promise<void> {
    const version = rel.version;
    if (!VERSION.test(version) || version === from) throw new UpdateError(`Tên bản "${version}" không hợp lệ.`);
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
      this.set("verifying", `Đang kiểm tra bản ${version}`, extra);
      const expected = /\b[a-f0-9]{64}\b/i.exec(await this.o.fetchText(rel.shaUrl))?.[0]?.toLowerCase();
      if (!expected) throw new UpdateError("Không đọc được mã kiểm tra SHA-256 của bản mới.");
      const actual = await sha256File(part);
      if (actual !== expected) throw new UpdateError("Mã kiểm tra SHA-256 không khớp: bản tải về bị hỏng hoặc bị thay đổi.");
      await this.extract(part, partial);
      rmSync(part, { force: true });
      // The zip's checked SHA-256: the installer's repair trusts a version folder only when this file is there.
      writeFileSync(join(partial, VERIFIED_FILE), `${actual}\n`);
      let m: ReleaseManifest;
      try {
        m = readManifest(partial);
      } catch (err) {
        throw new UpdateError(`Bản mới không có manifest.json đọc được (${msgOf(err)}).`);
      }
      if (m.version !== version || m.build !== rel.build) throw new UpdateError(`manifest.json của bản mới ghi ${m.version} (build ${m.build}), không phải ${version} (build ${rel.build}).`);
      if (m.node !== this.nodeVersion) throw new UpdateError(this.nodeMessage(m.node));
      if (!existsSync(join(partial, "bot.mjs"))) throw new UpdateError("Bản mới thiếu tệp bot.mjs.");
      rmSync(dir, { recursive: true, force: true }); // a leftover that is not this build (never the running one: checked above)
      renameSync(partial, dir);
    } catch (err) {
      cleanup();
      throw err;
    }
  }

  /** §7.5: put the bundle's launcher in `bin/launcher/<v>/`, point the shim at it, leave a marker and exit 75 so the service restarts into it. */
  private async swapLauncher(version: string, dir: string, m: ReleaseManifest, extra: StatusExtra): Promise<UpdateStatus> {
    const src = join(dir, "launcher.mjs");
    if (!existsSync(src)) return this.set("failed", `Bản ${version} cần trình khởi chạy mới nhưng không kèm launcher.mjs. Báo Tri.`, extra);
    if (!(await this.stopBot())) return this.set("failed", `Không dừng được bot cũ nên chưa cập nhật trình khởi chạy; bot cũ vẫn chạy. Báo Tri.`, extra);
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
    const status = this.set("switching", `Đang cập nhật trình khởi chạy lên bản ${name}; việc cập nhật sẽ tự tiếp tục sau khi khởi động lại.`, extra);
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
    if (existsSync(join(this.dataDir, "MOVED.txt"))) return this.set("failed", "Thư mục dữ liệu đã được chuyển sang máy khác; không đổi phiên bản ở đây.");
    const from = readPointer(this.o.root);
    const fromManifest = from !== null ? this.installedManifest(from) : undefined;
    if (from === null || !fromManifest) return this.set("failed", "Không xác định được phiên bản đang chạy; chưa quay lại được. Báo Tri.");
    let target: string | undefined;
    if (chosen !== undefined) {
      const m = VERSION.test(chosen) && chosen !== from && !this.isBad(chosen) ? this.installedManifest(chosen) : undefined;
      if (m && m.node === this.nodeVersion) target = chosen;
    } else {
      target = this.installed()
        .filter((x) => x.version !== from && x.manifest.build < fromManifest.build && x.manifest.node === this.nodeVersion)
        .sort((a, b) => b.manifest.build - a.manifest.build)[0]?.version;
    }
    if (target === undefined) return this.set("failed", chosen !== undefined ? `Không dùng được bản ${chosen} trên máy này.` : "Không có bản cũ hơn trên máy để quay lại.", { from });
    const extra = { from, to: target };
    this.set("switching", `Đang quay lại bản ${target}; bot tạm dừng vài phút`, extra);
    if (!(await this.stopBot())) return this.set("failed", `Không dừng được bot nên chưa quay lại bản ${target}; bot vẫn chạy bản ${from}. Báo Tri.`, extra);
    if (!(await this.pointTo(target))) {
      this.o.supervisor.start();
      return this.set("failed", `Không ghi được con trỏ phiên bản nên chưa quay lại bản ${target}; bot chạy lại bản ${from}.`, extra);
    }
    const problem = await this.startAndWatch(target, extra);
    if (problem) {
      this.markBad(target, problem);
      const switched = await this.switchBack(from);
      if (switched === "stop-failed") return this.set("failed", `Bản ${target} chạy không ổn (${problem}) nhưng không dừng được nó để trở lại bản ${from}. Báo Tri.`, extra);
      if (switched === "pointer-failed") {
        const runs = this.goodVersionRunning(target);
        if (runs === undefined) return this.noGoodVersionRunning(target, from, problem, extra);
        return this.set("failed", `Bản ${target} chạy không ổn (${problem}); đã trở lại bản ${runs}${this.pointerNote(runs)}.`, extra);
      }
      return this.set("failed", `Bản ${target} chạy không ổn (${problem}); đã trở lại bản ${from}.`, extra);
    }
    delete this.status_.lastUpdate;
    return this.set("rolled_back", `Đã quay lại bản ${target}.`, extra);
  }

  // ---------------------------------------------------------------- shared steps

  /** Starts the bot (on whatever current.txt names) and watches it; returns what was wrong, or undefined when healthy. */
  private async startAndWatch(version: string, extra: StatusExtra): Promise<string | undefined> {
    const exits = this.o.supervisor.exits;
    const startedAt = this.now();
    this.o.supervisor.start();
    const watchMs = this.o.watchMs ?? 5 * MINUTE;
    this.set("watching", `Đang theo dõi bản ${version} trong ${Math.max(1, Math.round(watchMs / MINUTE))} phút`, extra);
    const checkMs = this.o.checkMs ?? 5 * SECOND;
    const staleMs = this.o.staleMs ?? 90 * SECOND;
    // M27: a bot that is still starting (migrations, loading) gets 10 minutes, and need not beat meanwhile.
    const startingMs = this.o.startingMs ?? 10 * MINUTE;
    let lastBeat: number | undefined;
    let phase: string | undefined;
    for (;;) {
      await new Promise((r) => setTimeout(r, checkMs));
      const t = this.now();
      if (this.o.supervisor.exits !== exits || this.o.supervisor.state !== "running") return "bot dừng bất thường";
      const hb = this.readHealth();
      if (hb && hb.at >= startedAt) {
        lastBeat = hb.at;
        phase = hb.phase;
        if (phase === "failed") return hb.reasonVi ?? "bot không khởi động được";
        if (hb.failed.length > 0) return `tính năng ${hb.failed.join(", ")} không nạp được`;
      }
      const starting = phase === undefined || phase === "starting";
      if (starting && t - startedAt >= startingMs) return `bot vẫn đang khởi động sau ${Math.round(startingMs / SECOND)} giây`;
      if (!starting && t - (lastBeat ?? startedAt) > staleMs) return "bot không còn báo nhịp";
      if (t - startedAt >= watchMs && !starting) {
        if (!ALIVE.has(phase!)) return `bot chưa chạy được (trạng thái ${phase})`;
        return undefined;
      }
    }
  }

  private readHealth(): { at: number; phase: string; failed: string[]; reasonVi?: string } | undefined {
    try {
      const h = JSON.parse(readFileSync(join(this.dataDir, "health.json"), "utf8")) as { at?: unknown; phase?: unknown; features?: { failed?: unknown }; reasonVi?: unknown };
      const at = typeof h.at === "string" ? Date.parse(h.at) : Number.NaN;
      if (Number.isNaN(at) || typeof h.phase !== "string") return undefined;
      const failed = Array.isArray(h.features?.failed) ? (h.features.failed as { id?: unknown }[]).map((f) => (typeof f?.id === "string" ? f.id : "?")) : [];
      return { at, phase: h.phase, failed, ...(typeof h.reasonVi === "string" ? { reasonVi: h.reasonVi } : {}) };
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
    return changed.size > 0 ? `Thay đổi mặc định đang bị ghi đè trên máy này: ${[...changed].join(", ")}` : undefined;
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
  private restoreDatabase(before: Set<string>): string {
    const fresh = [...this.preMigrateCopies()].filter((n) => !before.has(n)).sort();
    const copy = fresh[fresh.length - 1];
    if (copy === undefined) return "cơ sở dữ liệu chưa bị thay đổi";
    const db = join(this.dataDir, DB_FILE);
    const temp = `${db}.restore-tmp`;
    const refuse = (why: string): string => {
      for (const f of [temp, `${temp}-wal`, `${temp}-shm`]) rmSync(f, { force: true });
      this.log(`not restoring the database from backups/${copy}: ${why}`);
      writePendingAlert(this.dataDir, {
        level: "critical", key: "update-restore-refused", titleVi: "Không khôi phục được cơ sở dữ liệu sau lần cập nhật lỗi",
        detailVi: `Bản sao trước khi cập nhật (backups\\${copy}) không dùng được (${why}), nên cơ sở dữ liệu hiện tại được giữ nguyên. Báo Tri.`,
        titleEn: "The database could not be restored after the failed update",
        detailEn: `The copy taken before the update (backups\\${copy}) cannot be used (${why}), so the current database is kept. Tell Tri.`,
      }, this.now());
      return `CHƯA khôi phục cơ sở dữ liệu vì bản sao trước khi cập nhật không dùng được (${why}); dữ liệu hiện tại được giữ nguyên`;
    };
    try {
      copyFileSync(join(this.dataDir, "backups", copy), temp);
    } catch (err) {
      return refuse(`không chép được: ${msgOf(err)}`);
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
        renameSync(f, aside(f));
        moved.push(f);
      }
      renameSync(temp, db);
    } catch (err) {
      for (const f of moved.reverse()) {
        try {
          rmSync(f, { force: true });
          renameSync(aside(f), f);
        } catch {
          // reported below
        }
      }
      return refuse(`không thay được tệp: ${msgOf(err)}`);
    }
    this.log(`database restored from backups/${copy}; the replaced files are kept as *.before-restore`);
    return "đã khôi phục cơ sở dữ liệu từ bản sao trước khi cập nhật";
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
        const node = rel.manifest.node === this.nodeVersion ? "" : ` ${this.nodeMessage(rel.manifest.node)}.`;
        this.set("idle", `Có bản mới ${rel.version}.${node}`, { from, to: rel.version, notesVi: rel.notesVi });
      } else {
        this.set("idle", `Đang dùng bản mới nhất (${from}).`, { from });
      }
    } catch (err) {
      this.log(`update check failed: ${msgOf(err)}`);
      this.set("idle", `Không kiểm tra được bản mới: ${netMsg(err)}`, { from });
    }
  }

  private set(state: UpdateState, messageVi: string, extra: StatusExtra = {}): UpdateStatus {
    const lastUpdate = this.status_.lastUpdate;
    this.status_ = {
      state, messageVi, at: new Date(this.now()).toISOString(),
      ...(extra.from !== undefined ? { from: extra.from } : {}),
      ...(extra.to !== undefined ? { to: extra.to } : {}),
      ...(extra.notesVi !== undefined && extra.notesVi.length > 0 ? { notesVi: extra.notesVi } : {}),
      ...(lastUpdate ? { lastUpdate } : {}),
    };
    this.log(`update ${state}: ${messageVi}`);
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
        return { ...s, state: "failed", messageVi: INTERRUPTED_VI, at };
      }
      return s;
    } catch {
      return { state: "idle", messageVi: "Chưa có thông tin cập nhật", at };
    }
  }
}
