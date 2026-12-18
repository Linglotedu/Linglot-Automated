import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writePendingAlert } from "./alerts.js";
import type { LatestRelease, ReleaseSource } from "./github.js";
import { sha256File } from "./github.js";
import type { BotRequest, OverrideDefault, UpdateState, UpdateStatus } from "./ipc.js";
import type { LogFn } from "./log.js";
import { compareVersions, readManifest, type ReleaseManifest } from "./manifest.js";
import { readPointer, versionDir, writeFileSynced, writePointer } from "./pointer.js";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
const DB_FILE = join("db", "linglot.sqlite");
const PRE_MIGRATE = /^pre-migrate-.*\.sqlite$/;
/** Heartbeat phases that count as alive in the health watch (Zalo being connected is not part of it, M27). */
const ALIVE = new Set(["running", "needs-qr", "needs-attention"]);
const KEEP_VERSIONS = 3;
/** Exit code that tells the service (WinSW) to start the launcher again; the boot shim then picks the staged one. */
export const EXIT_RESTART_LAUNCHER = 75;

/** Runs `node <script> <args>` and resolves with its exit code (1 when it could not start or timed out). */
export type RunNode = (script: string, args: string[], o: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number }) => Promise<number>;
/** Extracts a zip into a folder (created if needed); rejects when it cannot. */
export type Extract = (zipFile: string, destDir: string) => Promise<void>;

/** The parts of the Supervisor the updater uses. */
export type SupervisorPort = {
  readonly state: string;
  readonly exits: number;
  start(): void;
  stop(): Promise<void>;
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
  /** Ends the launcher process (after a launcher swap, with code 75). */
  exit?: (code: number) => void;
  /** Health watch after a switch: default 5 min, checked every 5 s, heartbeat stale after 90 s. */
  watchMs?: number;
  checkMs?: number;
  staleMs?: number;
  /** How long to wait for the bot's override list; default 10 s. */
  overridesTimeoutMs?: number;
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
 * Extracts with Windows' own `tar.exe` (bsdtar, Windows 10 and later; it refuses absolute paths and `..`). The
 * System32 copy is used by full path so another `tar` on PATH (Git's GNU tar cannot read zips) is never picked.
 */
export const tarExtract: Extract = (zipFile, destDir) =>
  new Promise((resolve, reject) => {
    mkdirSync(destDir, { recursive: true });
    const tar = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
    const child = spawn(tar, ["-xf", zipFile, "-C", destDir], { stdio: "ignore", windowsHide: true });
    child.on("error", (e) => reject(new Error(`tar.exe could not start: ${e.message}`)));
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`tar.exe exited with code ${code ?? "none"}`))));
  });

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
      detailVi: `Công việc "${job}" bị lỗi trong 24 giờ đầu sau khi cập nhật lên bản ${last.version}. Nếu bot chạy không ổn, bấm “Quay lại bản trước” ở trang Bảo trì.`,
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
    const m = this.installedManifest(version);
    if (!m) return this.set("failed", `Bản ${version} trên máy không đầy đủ (thiếu bot.mjs hoặc manifest.json).`, to);
    if (m.build <= fromManifest.build) return this.set("idle", `Đang dùng bản mới nhất (${from}).`, base);
    if (m.node !== this.nodeVersion) return this.set("failed", this.nodeMessage(m.node), to);
    if (compareVersions(m.minLauncher, this.o.launcherVersion) > 0) {
      if (o.resumed) return this.set("failed", `Bản ${version} cần trình khởi chạy ${m.minLauncher}, nhưng trình khởi chạy vẫn là ${this.o.launcherVersion}. Báo Tri.`, to);
      return this.swapLauncher(version, dir, m, to);
    }

    this.set("testing", `Đang thử bản ${version}`, to);
    const selfTest = await this.bot(dir, ["self-test", "--data", this.dataDir]);
    if (selfTest !== 0) return this.set("failed", `Bản ${version} không qua bước tự kiểm tra (mã ${selfTest}). Bot vẫn chạy bản ${from}.`, to);
    const dryRun = await this.bot(dir, ["migrate", "--dry-run", "--data", this.dataDir]);
    if (dryRun !== 0) return this.set("failed", `Bản ${version} không cập nhật được cơ sở dữ liệu trên bản sao (mã ${dryRun}). Bot vẫn chạy bản ${from}.`, to);
    const note = await this.overridesNote(dir);
    if (note) {
      to.notesVi = [...notesVi, note];
      this.set("testing", `Đang thử bản ${version}`, to);
    }

    this.set("switching", `Đang chuyển sang bản ${version}; bot tạm dừng vài phút`, to);
    await this.o.supervisor.stop();
    // A machine whose bot never wrote a database has nothing to back up (the bot's backup would refuse).
    const backup = existsSync(join(this.dataDir, DB_FILE)) ? await this.bot(versionDir(this.o.root, from), ["backup", "--data", this.dataDir]) : 0;
    if (backup !== 0) {
      this.o.supervisor.start();
      return this.set("failed", `Không sao lưu được dữ liệu trước khi cập nhật (mã ${backup}); bot chạy lại bản ${from}.`, to);
    }
    const before = this.preMigrateCopies();
    const migrated = await this.bot(dir, ["migrate", "--data", this.dataDir]);
    if (migrated !== 0) {
      const restored = this.restoreDatabase(before);
      this.pointTo(from);
      this.o.supervisor.start();
      return this.set("failed", `Cập nhật cơ sở dữ liệu cho bản ${version} thất bại (mã ${migrated}); ${restored}. Bot chạy lại bản ${from}. Báo Tri.`, to);
    }
    try {
      writePointer(this.o.root, version);
    } catch (err) {
      // The database is migrated, which the old version tolerates (migrations are additive).
      this.o.supervisor.start();
      return this.set("failed", `Không chuyển được sang bản ${version}: ${msgOf(err)}. Bot chạy lại bản ${from}.`, to);
    }
    this.status_.lastUpdate = { at: new Date(this.now()).toISOString(), version, build: m.build, from };
    this.log(`switched to ${version} (build ${m.build}); watching it`);
    const problem = await this.startAndWatch(version, to);
    if (problem) {
      await this.o.supervisor.stop();
      this.pointTo(from);
      this.o.supervisor.start();
      delete this.status_.lastUpdate;
      writePendingAlert(this.dataDir, {
        level: "critical", key: "update-rolled-back", titleVi: "Cập nhật không thành công, đã quay lại bản cũ",
        detailVi: `Bản ${version} chạy không ổn (${problem}) nên bot đã quay lại bản ${from}. Dữ liệu được giữ nguyên. Báo Tri.`,
      }, this.now());
      this.o.supervisor.nudgeAlerts();
      return this.set("rolled_back", `Bản ${version} chạy không ổn (${problem}); đã quay lại bản ${from}. Dữ liệu được giữ nguyên.`, to);
    }
    this.prune(version, from);
    return this.set("done", `Đã cập nhật lên bản ${version}.`, to);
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
    await this.o.supervisor.stop();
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
      const m = VERSION.test(chosen) && chosen !== from ? this.installedManifest(chosen) : undefined;
      if (m && m.node === this.nodeVersion) target = chosen;
    } else {
      target = this.installed()
        .filter((x) => x.version !== from && x.manifest.build < fromManifest.build && x.manifest.node === this.nodeVersion)
        .sort((a, b) => b.manifest.build - a.manifest.build)[0]?.version;
    }
    if (target === undefined) return this.set("failed", chosen !== undefined ? `Không dùng được bản ${chosen} trên máy này.` : "Không có bản cũ hơn trên máy để quay lại.", { from });
    const extra = { from, to: target };
    this.set("switching", `Đang quay lại bản ${target}; bot tạm dừng vài phút`, extra);
    await this.o.supervisor.stop();
    this.pointTo(target);
    const problem = await this.startAndWatch(target, extra);
    if (problem) {
      await this.o.supervisor.stop();
      this.pointTo(from);
      this.o.supervisor.start();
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
      if (t - (lastBeat ?? startedAt) > staleMs) return "bot không còn báo nhịp";
      if (t - startedAt >= watchMs) {
        if (phase === undefined || !ALIVE.has(phase)) return `bot chưa chạy được sau ${Math.round(watchMs / SECOND)} giây (trạng thái ${phase ?? "chưa có"})`;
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
    try {
      copyFileSync(join(this.dataDir, "backups", copy), temp);
      rmSync(`${db}-wal`, { force: true });
      rmSync(`${db}-shm`, { force: true });
      renameSync(temp, db);
      this.log(`database restored from backups/${copy}`);
      return "đã khôi phục cơ sở dữ liệu từ bản sao trước khi cập nhật";
    } catch (err) {
      rmSync(temp, { force: true });
      this.log(`could not restore the database from backups/${copy}: ${msgOf(err)}`);
      return `CHƯA khôi phục được cơ sở dữ liệu (bản sao: backups\\${copy})`;
    }
  }

  private pointTo(version: string): void {
    try {
      writePointer(this.o.root, version);
    } catch (err) {
      this.log(`could not write current.txt (${version}): ${msgOf(err)}`);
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

  private installed(): { version: string; manifest: ReleaseManifest }[] {
    let names: string[];
    try {
      names = readdirSync(join(this.o.root, "versions"), { withFileTypes: true }).filter((e) => e.isDirectory() && VERSION.test(e.name)).map((e) => e.name);
    } catch {
      return [];
    }
    return names.flatMap((version) => {
      const manifest = this.installedManifest(version);
      return manifest ? [{ version, manifest }] : [];
    });
  }

  /** Keeps the 3 newest versions (by build) plus the running and the previous one; folders without a manifest are left alone. */
  private prune(running: string, previous: string): void {
    const all = this.installed().sort((a, b) => b.manifest.build - a.manifest.build);
    const keep = new Set([...all.slice(0, KEEP_VERSIONS).map((x) => x.version), running, previous]);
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
      if (IN_PROGRESS.has(s.state) && !resuming) return { ...s, state: "failed", messageVi: "Lần cập nhật trước bị gián đoạn (trình khởi chạy đã dừng giữa chừng). Kiểm tra bot và thử lại.", at };
      return s;
    } catch {
      return { state: "idle", messageVi: "Chưa có thông tin cập nhật", at };
    }
  }
}
