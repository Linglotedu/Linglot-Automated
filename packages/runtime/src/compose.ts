import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  Alerts, Archive, Asks, Broadcasts, CatchUp, CommandBus, ConnectionLog, coreMigrations, createCoreMaintenance, createLogger, databaseLost, dropTestLimitOverrides, DB_FILE, DB_LOST_EN, DB_LOST_VI, DB_MARKER, Directory, Dispatcher, Drafts,
  EmailSink, enabledWithCore, EventBus, Heartbeat, integrityCheck, isMoved, loadMachineConfig, MediaStore, migrate, MigrationError, ModeRegistry, Limiter, classOpen, startReach, startState,
  openDatabase, Outbox, Pipeline, PluginHost, registerCoreSettings, ActionNames, IntentLog, Conversation, capabilitySheet, TypingIndicator, type CommandSettings, Scheduler, SettingsRegistry, sweepStaging,
  TelegramSink, testModeAllowList, audienceOf, refusalOf, REFUSAL_TEXT, ZOOM_ATTENDANCE, langOf, type OutboxSettings, withCoreFeatures, WorkflowEngine, CORE_MAINTENANCE_ID, TAKEOVER_REASON,
  type AiClient, type AlertLimits, type PipelineSettings, type Channel, type ChannelStatus, type ClosableLogger, type Clock, type CoreEvents, type Db,
  copyDatabase, settleAfterRestore, preMigrateBackupFile, alertFromTemplate, CHANNEL_REASONS, prunePreMigrateBackups, writeFailedHeartbeat,
  type HealthPhase, type LoadReport, type UpdateSettings, UPDATES_SCOPE, type SignInState, type MachineConfig, type MaintenanceSettings, type Mode, type OutgoingMessage, type PackDef, type Platform, type SentRef
} from "@linglot/core";
import { AI_PROMPTS_DIR, aiMigrations, createAiGateway, registerAiSettings } from "@linglot/ai";
import { KNOWN_SECRET_NAMES, type Host } from "@linglot/host";
import { createLauncherLink, type LauncherLink } from "./launcher-link.js";
import { acquireBotLock, type BotLock } from "./lock.js";

type ComposeOptions = {
  dataDir: string;
  /** Install root (`C:\Linglot`), or the repository in development. */
  root: string;
  host: Host;
  channel: Channel;
  /** Default: the AI gateway with this machine's keys. A client with a `probe()` gets the daily AI check, as the gateway does. */
  ai?: AiClient & { probe?: () => Promise<{ ok: boolean; detail: string }> };
  clock: Clock;
  /** Everything runs, nothing reaches Zalo: sends are logged (without text) and recorded as sent. */
  dryRun: boolean;
  pack: PackDef<unknown>;
  /** Pack features to load; default all. `core-maintenance` is always loaded. */
  enabled?: string[];
  /** Folder with `migrations/` (and `migrations/ai/`, `prompts/` in a bundle). In development: packages/core. */
  assetsRoot: string;
  version?: string;
  /** For the clock check. Default the global fetch. */
  fetchImpl?: typeof fetch;
  /** Default: the IPC link to the launcher (a no-op when the bot was not started by it). */
  launcher?: LauncherLink;
  /** Default: a daily file logger in `data/logs`. A logger passed in is not closed by `stop()`. */
  log?: ClosableLogger;
  random?: () => number;
  /** Heartbeat period; default 30 s. */
  heartbeatMs?: number;
  /**
   * Asks the process to end with `code` (the bot's own restart: a Zalo login hung beyond recovery). The launcher
   * restarts a bot that exits 1 with its usual crash backoff.
   */
  /** Overrides `pipeline.burstWaitMs` in memory (tests on FakeClock pass 0 without touching stored settings). */
  burstWaitMs?: number;
  requestExit?: (code: number) => void;
};

type BotPhase = HealthPhase | "stopped";

type BotStatus = {
  phase: BotPhase;
  version: string;
  pid: number;
  dryRun: boolean;
  channel: ChannelStatus;
  queue: { queued: number; drafts: number };
  features: LoadReport;
  familyHold?: string;
  familyHoldEn?: string;
  /** Every send is held because Zalo refuses the account (lifted by a restart). */
  sendHold?: { vi: string; en: string };
  /** Why the bot is not working normally (`needs-attention`, `failed`), in Vietnamese and English. */
  reasonVi?: string;
  reasonEn?: string;
  /** The daily automatic update (setting scope `updates`), for the launcher. */
  updates?: { auto: boolean; at: string };
  /** A broadcast is going out (one in state `running`). */
  broadcasting?: boolean;
};

/** The wired services, for the admin page (Task 24) and the test bot (Task 23b). */
export type BotServices = {
  db: Db;
  machine: MachineConfig;
  log: ClosableLogger;
  events: EventBus<CoreEvents>;
  settings: SettingsRegistry;
  directory: Directory;
  archive: Archive;
  modes: ModeRegistry;
  outbox: Outbox;
  dispatcher: Dispatcher;
  broadcasts: Broadcasts;
  drafts: Drafts;
  commands: CommandBus;
  asks: Asks;
  workflows: WorkflowEngine;
  scheduler: Scheduler;
  alerts: Alerts;
  plugins: PluginHost;
  pipeline: Pipeline;
  ai: AiClient;
  launcher: LauncherLink;
  /** Runs the clock check now (also hourly as a job). */
  checkClock(): Promise<void>;
};

export type Bot = {
  start(): Promise<void>;
  stop(): Promise<void>;
  status(): BotStatus;
  services: BotServices;
};

/** compose refused to build a bot (moved data folder, another bot running). `messageVi`/`messageEn` are for people. */
export class BotRefusedError extends Error {
  constructor(readonly reason: "moved" | "locked", readonly messageVi: string, readonly messageEn: string) {
    super(`Bot refused to start: ${reason}`);
    this.name = "BotRefusedError";
  }
}

/** The bot could not start. `reasonVi`/`reasonEn` are what `health.json`, the launcher and the admin page show. */
export class BotStartError extends Error {
  constructor(readonly kind: "config" | "database" | "migration" | "other", readonly reasonVi: string, readonly reasonEn: string, options?: { cause?: unknown }) {
    super(`Bot could not start (${kind}): ${reasonVi}`, options);
    this.name = "BotStartError";
  }
}

export const DB_BROKEN_VI = "Cơ sở dữ liệu bị lỗi, bot không chạy được nên Bảng điều khiển cũng không mở được — báo Tri để khôi phục từ bản sao lưu";
const DB_BROKEN_EN = "The database is damaged, so the bot cannot run and the dashboard does not open either — tell Tri to restore it from a backup";

/** The Vietnamese reason for a start-up failure. */
export function startFailureVi(err: unknown): string {
  if (err instanceof BotRefusedError) return err.messageVi;
  if (err instanceof BotStartError) return err.reasonVi;
  if (err instanceof MigrationError) return `Cập nhật cơ sở dữ liệu thất bại (${err.owner}/${err.id}): ${msgOf(err.cause)}. Báo Tri; bản sao lưu trước khi cập nhật vẫn còn.`;
  return `Bot không khởi động được: ${msgOf(err)}`;
}

/** The English reason for a start-up failure (beside `startFailureVi`). */
export function startFailureEn(err: unknown): string {
  if (err instanceof BotRefusedError) return err.messageEn;
  if (err instanceof BotStartError) return err.reasonEn;
  if (err instanceof MigrationError) return `A database update failed (${err.owner}/${err.id}): ${msgOf(err.cause)}. Tell Tri; the backup taken before the update is still there.`;
  return `The bot could not start: ${msgOf(err)}`;
}

/** Process exit code for a start-up failure: 2 moved (the launcher idles), 3 locked (it retries after back-off), 1 anything else. */
export function startExitCode(err: unknown): number {
  if (err instanceof BotRefusedError) return err.reason === "moved" ? 2 : 3;
  return 1;
}

/** True when `root` holds an installed service (the installer's `bin\service\LinglotAssistant.exe`), not a development checkout. */
export function installedTree(root: string): boolean {
  return existsSync(join(root, "bin", "service", "LinglotAssistant.exe"));
}

export const CONFIG_LOST_VI =
  "Tệp cấu hình máy (machine.yaml) bị mất, trống hoặc sai trên máy đã cài, nên bot không chạy (để không chạy nhầm ở chế độ thử, mất khoá và nhóm đã chọn). Chạy lại trình cài đặt “Cai dat Linglot.cmd” để sửa; nếu vẫn vậy, báo Tri.";
export const CONFIG_LOST_EN =
  "The machine's configuration file (machine.yaml) is missing, empty or wrong on an installed computer, so the bot does not run (rather than run by mistake in development mode, without its keys and chosen groups). Run the installer “Cai dat Linglot.cmd” again to fix it; if that does not help, tell Tri.";

/**
 * Reads machine.yaml, turning any problem into a Vietnamese `BotStartError`. With `root` of an installed service, a
 * missing or empty file, or one whose host is not `windows-service`, is refused too: the defaults are a development
 * machine's, never safe on the production PC.
 */
export function loadMachineConfigVi(dataDir: string, root?: string): MachineConfig {
  let machine: MachineConfig;
  try {
    machine = loadMachineConfig(dataDir);
  } catch (err) {
    throw new BotStartError("config", `Không đọc được tệp cấu hình máy (machine.yaml): ${msgOf(err)}`, `The machine's configuration file (machine.yaml) could not be read: ${msgOf(err)}`, { cause: err });
  }
  if (root !== undefined && installedTree(root)) {
    const file = join(dataDir, "config", "machine.yaml");
    const text = existsSync(file) ? readFileSync(file, "utf8") : "";
    if (text.trim() === "" || machine.host !== "windows-service") throw new BotStartError("config", CONFIG_LOST_VI, CONFIG_LOST_EN);
  }
  return machine;
}


/** Leaves a critical alert where the next start (or the launcher) picks it up, when the database cannot hold it. */
function writePendingAlert(dataDir: string, now: Date, a: { key: string; titleVi: string; detailVi: string; titleEn: string; detailEn: string }): void {
  try {
    const dir = join(dataDir, "alerts", "pending");
    mkdirSync(dir, { recursive: true });
    const name = `${now.toISOString().replace(/[-:.]/g, "")}-${a.key.replace(/[^a-z0-9-]/gi, "-")}.json`;
    writeFileSync(join(dir, `${name}.tmp`), JSON.stringify({ level: "critical", ...a, at: now.toISOString() }));
    renameSync(join(dir, `${name}.tmp`), join(dir, name));
  } catch {
    // best effort: health.json still carries the reason
  }
}

export const MOVED_MESSAGE_VI = "Dữ liệu trên máy này đã được chuyển sang máy khác (có tệp MOVED.txt). Bot không chạy ở đây nữa. Xóa MOVED.txt nếu thật sự muốn chạy lại trên máy này.";
export const MOVED_MESSAGE_EN = "The data on this computer has moved to another computer (there is a MOVED.txt file). The bot no longer runs here. Delete MOVED.txt only if it really should run on this computer again.";

/** Sends nothing to Zalo; the outbox still records the message as sent (dry run). */
function dryRunChannel(inner: Channel, clock: Clock, log: ClosableLogger): Channel {
  let n = 0;
  const ref = (): SentRef => {
    n++;
    return { msgId: `dry-${n}`, cliMsgId: `dry-cli-${n}`, at: clock.now() };
  };
  return {
    start: (fn) => inner.start(fn),
    send: (m: OutgoingMessage) => {
      log.info({ threadId: m.threadId, threadKind: m.threadKind, images: m.images?.length ?? 0, files: m.files?.length ?? 0 }, "dry run: message not sent");
      return Promise.resolve(ref());
    },
    react: (r, emoji) => {
      log.info({ threadId: r.threadId, emoji }, "dry run: reaction not sent");
      return Promise.resolve();
    },
    ...(inner.unsend ? { unsend: (r) => {
      log.info({ threadId: r.threadId }, "dry run: message not taken back");
      return Promise.resolve();
    } } satisfies Partial<Channel> : {}),
    listGroups: () => inner.listGroups(),
    groupMembers: (id) => inner.groupMembers(id),
    ...(inner.oldMessages ? { oldMessages: (id, from) => (inner.oldMessages as NonNullable<Channel["oldMessages"]>).call(inner, id, from) } satisfies Partial<Channel> : {}),
    downloadMedia: (a, max) => inner.downloadMedia(a, max),
    status: () => inner.status(),
    ...(inner.onStatus ? { onStatus: (fn: (s: ChannelStatus) => void) => (inner.onStatus as (f: typeof fn) => () => void).call(inner, fn) } : {}),
    ...("stop" in inner && typeof inner.stop === "function" ? { stop: () => (inner as { stop(): void }).stop() } : {}),
    ...(inner.signInAgain ? { signInAgain: () => (inner.signInAgain as () => Promise<void>).call(inner) } : {}),
    ...(inner.signInAgainState ? { signInAgainState: () => (inner.signInAgainState as () => SignInState).call(inner) } : {}),
    ...(inner.startQrSignIn ? { startQrSignIn: () => (inner.startQrSignIn as () => Promise<void>).call(inner) } : {}),
    ...(inner.qrSignInState ? { qrSignInState: () => (inner.qrSignInState as () => SignInState).call(inner) } : {}),
  };
}

/** Outbox senders that belong to the core, not to a feature (pipeline replies, asks). */
const CORE_SENDERS = new Set(["core-pipeline", "core-ask", "core-admin"]);
const TAKEOVER_TITLE_VI = "Zalo của bot đã dừng: tài khoản đang được dùng ở nơi khác";
const TAKEOVER_DETAIL_VI =
  "Tài khoản Zalo của bot bị một phiên khác (máy hoặc trình duyệt khác) chiếm hai lần trong 10 phút, nên bot ngừng kết nối để tài khoản không bị khoá. " +
  "Bot không nhận và không gửi tin cho tới khi đăng nhập lại: hãy đăng xuất Zalo ở nơi khác, rồi mở Bảng điều khiển, mục Zalo, bấm “Đăng nhập lại” và quét mã QR.";
const TAKEOVER_TITLE_EN = "The bot's Zalo has stopped: the account is in use somewhere else";
const TAKEOVER_DETAIL_EN =
  "Another session (another computer or browser) took over the bot's Zalo account twice in 10 minutes, so the bot disconnected to keep the account from being locked. " +
  "The bot neither receives nor sends until it signs in again: sign Zalo out elsewhere, then open the dashboard, Zalo, press “Sign in again” and scan the QR code.";
const LOGIN_STUCK_TITLE_VI = "Đăng nhập Zalo bị treo; bot sẽ tự khởi động lại";
const LOGIN_STUCK_TITLE_EN = "Zalo sign-in is stuck; the bot will restart itself";
const LOGIN_STUCK_DETAIL_EN = "A Zalo sign-in made no progress for more than 10 minutes. The bot restarts itself to drop the stuck sign-in; the saved session is kept. If this keeps happening, tell Tri.";
const LOGIN_STUCK_DETAIL_VI = "Một lần đăng nhập Zalo không có tiến triển hơn 10 phút. Bot tự khởi động lại để bỏ lần đăng nhập bị treo; phiên đăng nhập đã lưu được giữ. Nếu lặp lại nhiều lần, báo Tri.";
/** Channel states that mean "no connection to Zalo" (not a sign-in a person must do): after 20 minutes, one alert. */
const NETWORK_DOWN = new Set<string>([CHANNEL_REASONS.offline, CHANNEL_REASONS.reconnecting, CHANNEL_REASONS.connecting, CHANNEL_REASONS.needsSignIn, CHANNEL_REASONS.disconnected]);
const DOWN_ALERT_AFTER_MS = 20 * 60_000;
const AI_KEY_NAMES = KNOWN_SECRET_NAMES.filter((n) => n.startsWith("AI_"));
const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Wires every package into one bot (boot order in compose-notes.md). Refuses (`BotRefusedError`) when the data folder
 * was moved away or another bot holds `data/bot.lock`. The first heartbeat (`starting`) is written before anything
 * else is opened. Nothing is sent and the channel is not started until `start()`.
 */
export async function compose(o: ComposeOptions): Promise<Bot> {
  try {
    return await composeBot(o);
  } catch (err) {
    // A refused lock belongs to the bot that holds it: its health.json is not ours to overwrite.
    if (!(err instanceof BotRefusedError && err.reason === "locked")) {
      try {
        writeFailedHeartbeat(join(o.dataDir, "health.json"), { at: o.clock.now(), reasonVi: startFailureVi(err), reasonEn: startFailureEn(err), version: o.version ?? DEV_VERSION });
      } catch {
        // the folder may not be writable; the error is still thrown
      }
    }
    throw err;
  }
}

const DEV_VERSION = "0.0.0-dev";

async function composeBot(o: ComposeOptions): Promise<Bot> {
  const { dataDir, clock } = o;
  if (isMoved(dataDir)) throw new BotRefusedError("moved", MOVED_MESSAGE_VI, MOVED_MESSAGE_EN);
  let lock: BotLock;
  try {
    lock = acquireBotLock(dataDir, { startedAt: clock.now().toISOString() });
  } catch (err) {
    if (err instanceof Error && "messageVi" in err) {
      const locked = err as Error & { messageVi: string; messageEn?: string };
      throw new BotRefusedError("locked", locked.messageVi, locked.messageEn ?? locked.messageVi);
    }
    throw err;
  }

  const version = o.version ?? DEV_VERSION;
  let phase: BotPhase = "starting";
  let reasonVi: string | undefined;
  let reasonEn: string | undefined;
  let features: LoadReport = { loaded: [], failed: [] };
  let dispatcherRef: Dispatcher | undefined;
  let dbRef: Db | undefined;
  const count = (state: string): number => (dbRef ? (dbRef.prepare("SELECT COUNT(*) AS n FROM outbox WHERE state = ?").get(state) as { n: number }).n : 0);
  let updatesRef: (() => UpdateSettings) | undefined;
  const broadcasting = (): boolean => (dbRef ? (dbRef.prepare("SELECT COUNT(*) AS n FROM broadcasts WHERE state = 'running'").get() as { n: number }).n > 0 : false);
  const status = (): BotStatus => {
    const channel = o.channel.status();
    const live: BotPhase = phase === "running" && channel.needsQr ? "needs-qr" : phase;
    const hold = dispatcherRef?.familyHoldReason();
    const holdEn = dispatcherRef?.familyHoldReasonEn();
    const sendHold = dispatcherRef?.sendHoldReason();
    return {
      phase: live, version, pid: process.pid, dryRun: o.dryRun, channel,
      queue: { queued: count("queued"), drafts: count("draft") }, features,
      ...(hold !== undefined ? { familyHold: hold, familyHoldEn: holdEn ?? hold } : {}),
      ...(sendHold !== undefined ? { sendHold } : {}),
      ...(reasonVi !== undefined ? { reasonVi, reasonEn: reasonEn ?? reasonVi } : {}),
      ...(updatesRef && dbRef ? { updates: ((u) => ({ auto: u.auto, at: u.autoAt }))(updatesRef()), broadcasting: broadcasting() } : {}),
    };
  };
  // Declared before the heartbeat: its onError reads it, and the first beat runs at once (a failed first write must log, not throw).
  let log: ClosableLogger | undefined;
  const heartbeat = new Heartbeat({
    file: join(dataDir, "health.json"),
    clock,
    ...(o.heartbeatMs !== undefined ? { intervalMs: o.heartbeatMs } : {}),
    snapshot: () => {
      const s = status();
      return { ...s, phase: s.phase === "stopped" ? "stopping" : s.phase };
    },
    onError: (err) => log?.warn({ err: msgOf(err) }, "heartbeat could not be written"),
  });
  heartbeat.beat();

  const ownsLog = o.log === undefined;
  let db: Db | undefined;
  let alertsRef: Alerts | undefined;
  try {
    const machine = loadMachineConfigVi(dataDir, o.root);
    log = o.log ?? createLogger({ dir: join(dataDir, "logs"), clock });
    const logger = log;
    if (databaseLost(dataDir)) {
      // Opening would create a new empty database and the bot would run on it with nobody told: refuse instead.
      const alert = {
        key: "db.missing", titleVi: "Cơ sở dữ liệu bị mất, bot không khởi động", detailVi: `${DB_LOST_VI}.`,
        titleEn: "The database is missing; the bot does not start", detailEn: `${DB_LOST_EN}.`,
      };
      logger.error({}, "database missing although one existed; not starting");
      try {
        await new TelegramSink({ getSecret: (n) => o.host.secrets.get(n), log: logger }).send({ level: "critical", ...alert, at: clock.now() });
      } catch (err) {
        logger.warn({ err: msgOf(err) }, "missing-database alert could not be sent");
      }
      writePendingAlert(dataDir, clock.now(), alert);
      throw new BotStartError("database", DB_LOST_VI, DB_LOST_EN);
    }
    mkdirSync(join(dataDir, "db"), { recursive: true });
    let integrity: string;
    try {
      db = openDatabase(join(dataDir, DB_FILE));
      dbRef = db;
      integrity = integrityCheck(db);
    } catch (err) {
      integrity = msgOf(err);
    }
    if (integrity !== "ok") {
      // Nothing may run (or migrate) on a damaged database. The alert cannot be stored in it: send it straight to
      // Telegram and leave a pending file.
      const alert = {
        key: "db.integrity", titleVi: "Cơ sở dữ liệu bị lỗi, bot không khởi động", detailVi: `Kiểm tra toàn vẹn báo: ${integrity}. ${DB_BROKEN_VI}.`,
        titleEn: "The database is damaged; the bot does not start", detailEn: `The integrity check reported: ${integrity}. ${DB_BROKEN_EN}.`,
      };
      logger.error({ integrity }, "database integrity check failed; not starting");
      try {
        await new TelegramSink({ getSecret: (n) => o.host.secrets.get(n), log: logger }).send({ level: "critical", ...alert, at: clock.now() });
      } catch (err) {
        logger.warn({ err: msgOf(err) }, "integrity alert could not be sent");
      }
      writePendingAlert(dataDir, clock.now(), alert);
      throw new BotStartError("database", DB_BROKEN_VI, DB_BROKEN_EN);
    }
    if (!db) throw new Error("database not open");
    await sweepStaging(dataDir, clock);

    // Core and AI schema first (M6). A database that already has data is snapshotted before its first pending migration.
    const hadSchema = (db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = '_migrations'").get() as { n: number }).n > 0;
    const aiAssets = existsSync(join(o.assetsRoot, "migrations", "ai")) ? { assetsRoot: o.assetsRoot } : {};
    const theDb = db;
    const base = migrate(theDb, [...coreMigrations({ assetsRoot: o.assetsRoot }), ...aiMigrations(aiAssets)], {
      clock,
      ownerOrder: ["core", "ai"],
      beforeFirst: () => {
        if (!hadSchema) return;
        const file = preMigrateBackupFile(dataDir, clock.now());
        theDb.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
        prunePreMigrateBackups(dataDir);
      },
    });
    const broken = base.failures[0];
    if (broken) throw new MigrationError(broken.owner, broken.id, broken.error);
    const testLimits = dropTestLimitOverrides(db);
    if (testLimits > 0) logger.warn({ rows: testLimits }, "removed outbox test limits left on this database");
    if (!existsSync(join(dataDir, DB_MARKER))) writeFileSync(join(dataDir, DB_MARKER), `${clock.now().toISOString()}\n`);
    heartbeat.beat(); // migrations can be long: show we are still starting

    const settings = new SettingsRegistry(db, { now: () => clock.now(), logger });
    registerCoreSettings(settings);
    registerAiSettings(settings);
    updatesRef = () => settings.effective<UpdateSettings>(UPDATES_SCOPE);

    const events = new EventBus<CoreEvents>(logger);
    const getSecret = (name: string): Promise<string | undefined> => o.host.secrets.get(name);
    const alerts = new Alerts({
      events, clock, db, log: logger,
      sinks: [
        // Alerts are written in the control room's language (setting `language.control`).
        new TelegramSink({ getSecret, log: logger, lang: () => langOf(settings, "control") }),
        new EmailSink({ getSecret, getRecipients: () => settings.effective<{ emailTo: string[] }>("alerts").emailTo, log: logger, lang: () => langOf(settings, "control") }),
      ],
      limits: () => {
        const s = settings.effective<AlertLimits>("alerts");
        return { maxPerMinute: s.maxPerMinute, maxPerMinutePerSink: s.maxPerMinutePerSink, maxCriticalPerMinute: s.maxCriticalPerMinute };
      },
    });
    alertsRef = alerts;
    const stopAlerts = alerts.start();
    try {
      await alerts.drainPendingFiles(join(dataDir, "alerts", "pending"));
    } catch (err) {
      logger.warn({ err: msgOf(err) }, "pending alert files could not be read");
    }

    const pinned = (): { controlGroupId?: string; testGroupId?: string } => ({
      ...(machine.controlGroupId !== undefined ? { controlGroupId: machine.controlGroupId } : {}),
      ...(machine.testGroupId !== undefined ? { testGroupId: machine.testGroupId } : {}),
    });
    const archive = new Archive(db, clock);
    const directory = new Directory(db, clock, logger);
    const modes = new ModeRegistry(db, { clock, directory });
    // The platform's own replies (command results, approval questions) are not features: they always send.
    // A feature's own sends follow its mode.
    const inside = new Set(o.pack.features.filter((f) => f.managementOnly === true).map((f) => f.id));
    const familyFeature = o.pack.conversation?.familyFeature;
    /**
     * The mode of one message. His own words in a family's group follow the feature that answers families, so nothing is said
     * there before he is started; and while he was started for some classes only, what a feature sends to the others is a draft.
     * What a person approved, or typed on the dashboard, always goes.
     */
    const sendMode = (f: string, m: { threadId: string; threadKind: string }, cleared?: string): Mode => {
      const group = m.threadKind === "group" ? directory.group(m.threadId) : null;
      const family = group?.kind === "private" || group?.kind === "one_to_one";
      const own = CORE_SENDERS.has(f);
      const mode = !own ? modes.get(f) : family && f === "core-pipeline" && familyFeature !== undefined && features.loaded.includes(familyFeature) ? modes.get(familyFeature) : "auto";
      if (own || inside.has(f) || cleared?.startsWith("ask:") || cleared?.startsWith("broadcast:") || (mode !== "auto" && mode !== "confirm")) return mode;
      return classOpen(settings, group?.classId) ? mode : "shadow";
    };
    const speaksTo = (threadId: string): boolean => ["auto", "confirm"].includes(sendMode(familyFeature ?? "core-pipeline", { threadId, threadKind: "group" }));
    const outbox = new Outbox(db, {
      clock, settings, modeOf: sendMode,
      // The language of a message follows who reads the thread, derived the way the dispatcher derives it.
      audienceOf: (threadId, threadKind) => audienceOf(threadId, threadKind, { directory, pinned, staffRoles: () => settings.effective<OutboxSettings>("outbox").staffRoles }),
      refusalOf: (m, cleared) => refusalOf(m, cleared, { directory, pinned }),
      onRefused: ({ threadId, feature, refused }) => {
        logger.warn({ threadId, feature, refused }, "a message was refused by the rules on where the account may write");
        const name = directory.group(threadId)?.name ?? threadId;
        const why = REFUSAL_TEXT[refused];
        // One alert per reason (the alerts merge repeats by key): the groups are in the outbox with their reason.
        void events.emit("alert.raised", {
          // A family somebody switched off is what they asked for, not a fault.
          level: refused === "family-off" ? "info" : "warn",
          key: `send-refused:${refused}`,
          titleVi: "Có tin Vinh không được gửi vào nhóm",
          detailVi: `Nhóm “${name}”: ${why.vi}. Tin đó không gửi. Nhắn trong nhóm điều hành để đổi, ví dụ “nhóm … là nhóm chính lớp B1.9”, “nhắn lại nhà Minh lớp B1.9”.`,
          titleEn: "A message was not allowed into a group",
          detailEn: `Group “${name}”: ${why.en}. The message was not sent. Type in the control group to change it, for example “the group … is the main group of B1.9”, “write to the family of Minh in B1.9 again”.`,
        });
      },
    });
    const limiter = new Limiter(db, { settings, lastIncomingAt: (t) => archive.lastIncomingAt(t) });
    const allowList = testModeAllowList({ testMode: machine.testMode, testAllowList: machine.testAllowList, ...(machine.testGroupId !== undefined ? { testGroupId: machine.testGroupId } : {}) });
    const random = o.random ?? Math.random;
    const channel = o.dryRun ? dryRunChannel(o.channel, clock, logger) : o.channel;
    const link = new ConnectionLog(db);
    const dispatcher = new Dispatcher({
      outbox, limiter, channel, directory, archive, bus: events, settings, clock, random, pinned, logger, link,
      allowedThreads: () => allowList,
      // The approval of a main-group post was checked when it was queued.
      refusalOf: (m) => refusalOf(m, m.feature === ZOOM_ATTENDANCE ? ZOOM_ATTENDANCE : "queued", { directory, pinned }),
    });
    dispatcherRef = dispatcher;
    const broadcasts = new Broadcasts(db, { outbox, clock, settings, random, logger });
    const drafts = new Drafts(db, { directory });

    let ai: AiClient;
    let aiProbe: (() => Promise<{ ok: boolean; detail: string }>) | undefined;
    if (o.ai) {
      const injected = o.ai;
      ai = injected;
      if (injected.probe) aiProbe = () => (injected.probe as () => Promise<{ ok: boolean; detail: string }>).call(injected);
    } else {
      const gateway = createAiGateway({
        db, clock, settings, getSecret, log: logger, events,
        // A bundle carries the prompts in its assets; a development checkout reads the AI package's own folder.
        promptsRoot: existsSync(join(o.assetsRoot, "prompts")) ? join(o.assetsRoot, "prompts") : AI_PROMPTS_DIR,
        mediaRoot: join(dataDir, "media"),
        ...(o.fetchImpl ? { fetchImpl: o.fetchImpl } : {}),
      });
      ai = gateway;
      aiProbe = () => gateway.probe();
    }

    const theDb2 = db;
    const launcher = o.launcher ?? createLauncherLink();
    const scheduler = new Scheduler({
      db, clock, bus: events, log: logger,
      jobs: () => plugins.report().jobs,
      ctxOf: (f) => plugins.ctxOf(f),
      settingsOf: (f, classId) => settings.effective(f, classId),
      // Until the pack provides its own class list (Task 29), the classes are those of active classified groups.
      listClasses: () => (theDb2.prepare("SELECT DISTINCT class_id FROM dir_groups WHERE class_id IS NOT NULL AND active = 1 ORDER BY class_id").all() as { class_id: string }[]).map((r) => r.class_id),
      // The launcher watches job failures for 24 h after an update (M18).
      onJobError: (job, at) => void launcher.reportJobError(job, at),
    });
    const asks = new Asks({
      db, clock, schedule: scheduler, outbox, directory, events,
      commands: () => commands,
      defaultThreadId: () => machine.controlGroupId,
      names: () => settings.effective<PipelineSettings>("pipeline").names,
      judged: () => conversation.enabled(),
      log: logger,
    });
    const commands: CommandBus = new CommandBus({
      db, clock, directory, modes, outbox, events, ask: asks, log: logger,
      ...(o.pack.classScopes ? { classScopes: o.pack.classScopes } : {}),
      view: () => ({ directory, pinned, settings, now: () => clock.now() }),
      approvalHours: () => settings.effective<{ approvalHours: number }>("commands").approvalHours,
    });
    const commandSettings = (): CommandSettings => settings.effective<CommandSettings>("commands");
    const intents = new ActionNames();
    const intentLog = new IntentLog(db, clock);
    // Every message for the account that is no exact command: one conversation, with the person's own tools (conversation/turn.ts).
    // A feature that is not loaded must not cost him his voice: without its state he only knows a little less.
    const packState = (): string[] => {
      try {
        return o.pack.conversation?.state?.(plugins.packServices(), clock.now()) ?? [];
      } catch (err) {
        logger.warn({ err: msgOf(err) }, "conversation: the pack's live state could not be read");
        return [];
      }
    };
    const conversation = new Conversation({
      ai, clock, log: logger,
      enabled: () => commandSettings().naturalLanguage,
      timeoutMs: () => commandSettings().naturalTimeoutMs,
      ...(o.pack.conversation?.checkFamilyReply ? { familyCheck: o.pack.conversation.checkFamilyReply } : {}),
      ...(o.pack.conversation?.skills ? { skills: o.pack.conversation.skills } : {}),
      record: (r) => {
        try {
          intentLog.record(r);
        } catch (err) {
          logger.warn({ err: msgOf(err) }, "intent log row could not be written");
        }
      },
    });
    const workflows = new WorkflowEngine({ db, clock, schedule: scheduler, asks, events, log: logger });

    const hasAiKey = async (): Promise<boolean> => {
      for (const n of AI_KEY_NAMES) {
        try {
          if (await o.host.secrets.get(n)) return true;
        } catch {
          // unreadable: counts as missing
        }
      }
      return false;
    };
    const maintenance = createCoreMaintenance({
      dataDir, db, clock, log: logger, alerts, archive, channel, groups: () => directory.activeGroups(),
      settings: () => settings.effective<MaintenanceSettings>(CORE_MAINTENANCE_ID),
      backupCopyDir: () => {
        try {
          return loadMachineConfig(dataDir).backupCopyDir;
        } catch {
          return machine.backupCopyDir;
        }
      },
      getSecret, hasAiKey,
      ...(aiProbe ? { aiProbe } : {}),
      fetchImpl: o.fetchImpl ?? fetch,
      holdFamily: (reason, reasonEn) => dispatcher.holdFamily(reason, reasonEn),
      version, hostName: machine.host,
    });

    const platform: Platform = {
      db, clock, log: logger, settings, events: events as Platform["events"], directory, outbox, broadcasts, drafts, commands, modes, intents, ai, ask: asks,
      schedule: scheduler, assetsRoot: o.assetsRoot,
      archive,
      channel: {
        listGroups: () => channel.listGroups(), groupMembers: (id) => channel.groupMembers(id), status: () => channel.status(),
        ...(channel.oldMessages ? { oldMessages: (id, from) => (channel.oldMessages as NonNullable<Channel["oldMessages"]>)(id, from) } satisfies Partial<Channel> : {}),
        ...(channel.unsend ? { unsend: (ref) => (channel.unsend as NonNullable<Channel["unsend"]>)(ref) } satisfies Partial<Channel> : {}),
      },
      media: new MediaStore({ dir: join(dataDir, "media"), download: (a, max) => channel.downloadMedia(a, max), clock, convert: o.pack.convertMedia }),
      pinned,
      admins: () => machine.admins,
      sendHold: { reason: () => dispatcher.sendHoldReason(), lift: () => dispatcher.liftSendHold() },
      alerts,
      health: () => status(),
      secrets: { get: getSecret },
      fetch: o.fetchImpl ?? fetch,
    };
    const plugins = new PluginHost(platform);
    features = plugins.load(withCoreFeatures(o.pack, [maintenance.feature]), enabledWithCore(o.pack, o.enabled));
    heartbeat.beat();
    for (const w of plugins.report().workflows) workflows.register(w.workflow);
    for (const f of features.failed) {
      alerts.raise({ level: "warn", key: `feature-failed:${f.id}`, titleVi: `Tính năng ${f.id} không nạp được`, detailVi: f.reasonVi, titleEn: `Feature ${f.id} did not load`, detailEn: f.reasonEn });
    }

    /** What works now, from the real modes and state: the only thing Vinh may claim about himself. */
    const capabilities = (c: { state: boolean }): string => {
      const loaded = new Set(features.loaded);
      const box = settings.effective<OutboxSettings>("outbox");
      const start = startState({ modes, settings });
      const reach = startReach(directory, start.classes);
      const where = start.classes.length > 0 ? ` (chỉ lớp ${start.classes.join(", ")})` : "";
      const off = directory.activeGroups().filter((g) => (g.kind === "private" || g.kind === "one_to_one") && g.confirmed && !directory.voiceOn(g.zaloId)).length;
      return capabilitySheet({
        features: o.pack.features.filter((f) => loaded.has(f.id)).map((f) => ({ title: f.title.vi, mode: modes.get(f.id) })),
        ...(c.state ? { state: [
          ...(box.paused ? ["Đang DỪNG GỬI theo lệnh của quản lý: em chỉ nhắn được trong nhóm điều hành và tin riêng với nhân viên."] : []),
          ...(machine.testMode ? ["Đang chạy thử: em chỉ gửi được vào nhóm thử nghiệm."] : []),
          start.running.length > 0
            ? `Em ĐÃ được cho bắt đầu làm thật${where}: ${reach.main} nhóm chính, ${reach.teachers} nhóm giáo viên, ${reach.families} nhóm riêng.${start.drafting.length > 0 ? " Vài việc vẫn mới soạn nháp." : ""}`
            : `Em CHƯA được cho bắt đầu: việc tự nhắn cho lớp, thầy cô và gia đình mới soạn nháp. Quản lý nhắn “Vinh bắt đầu đi” (hoặc “bắt đầu với lớp … trước”) là em làm thật; ngoài câu đó không cần duyệt hay báo từng nhà, từng nhóm.`,
          ...(off > 0 ? [`${off} nhóm riêng em không nhắn vì quản lý bảo ngừng; “nhắn lại nhà … lớp …” là em nhắn lại.`] : []),
          "Nhóm chính của lớp: em tự nhắc lịch học trước 30 phút và đăng bảng thống kê thứ Sáu, thứ Hai; tin khác thì người nhờ gửi duyệt một lần. Nhóm GV LINGLOT ONLINE: em chỉ đọc.",
          ...packState(),
        ] } : {}),
      });
    };
    const pipeline = new Pipeline({
      archive, directory, events, asks, commands, conversation, outbox, settings, pinned, clock, log: logger,
      describe: { action: (id) => commands.info(id), intent: (id) => intents.info(id) },
      ...(o.pack.conversation?.pages ? { pages: o.pack.conversation.pages } : {}),
      ...(o.pack.conversation?.notebook ? { notebook: o.pack.conversation.notebook(plugins.packServices()) } : {}),
      capabilities, media: platform.media, modeOf: (f) => (CORE_SENDERS.has(f) ? "auto" : modes.get(f)), speaksTo,
      // A dry run reaches no Zalo, so it shows no typing either (its channel has no `typing`).
      typing: new TypingIndicator({ channel, allowed: (t, k) => dispatcher.typingAllowed(t, k) && sendMode("core-pipeline", { threadId: t, threadKind: k }) !== "shadow", clock, log: logger }),
      speakable: (t, k) => dispatcher.speakable(t, k),
      meId: () => o.channel.status().account?.id,
      // The templates live in the bundle's assets (not beside the code, which is one file in a release).
      templatesDir: join(o.assetsRoot, "templates"),
      waitMinutes: () => commandSettings().suggestionMinutes,
      ...(o.burstWaitMs !== undefined ? { burstWaitMs: o.burstWaitMs } : {}),
    });
    const catchUp = new CatchUp({ link, clock, channel, groups: () => directory.activeGroups(), deliver: (events) => pipeline.catchUp(events), log: logger });
    launcher.setOverridesProvider(() => settings.overrideDefaults());
    // The launcher leaves alerts (for example the post-update watch) as files; read them now, not at the next start.
    launcher.onAlertsPending(() => {
      void alerts.drainPendingFiles(join(dataDir, "alerts", "pending")).catch((err: unknown) => logger.warn({ err: msgOf(err) }, "pending alert files could not be read"));
    });

    let channelStart: Promise<void> | undefined;
    const services: BotServices = {
      db, machine, log: logger, events, settings, directory, archive, modes, outbox, dispatcher, broadcasts, drafts, commands, asks, workflows,
      scheduler, alerts, plugins, pipeline, ai, launcher, checkClock: () => maintenance.checkClock(),
    };
    const theDb3 = db;
    // A channel that stopped because another session took the account over needs a person: one critical alert each time.
    let stopStatusWatch: (() => void) | undefined;
    let takenOver = false;
    let stuckHandled = false;
    let downSince: Date | undefined;
    let downAlertKey: string | undefined;
    let cancelDownTimer: (() => void) | undefined;
    const raiseFromTemplate = (level: "critical" | "warn", key: string, name: string): void => {
      try {
        alerts.raise({ level, key, ...alertFromTemplate(join(o.assetsRoot, "templates"), name) });
      } catch (err) {
        logger.error({ err: msgOf(err), name }, "alert template could not be rendered");
      }
    };
    const watchStatus = (s: ChannelStatus): void => {
      void events.emit("channel.status", s); // features react to it (the group registry syncs right after a sign-in)
      const now = !s.connected && s.reason === TAKEOVER_REASON;
      if (now && !takenOver) {
        logger.error({}, "the Zalo account was taken over by another session; the channel stopped");
        alerts.raise({ level: "critical", key: "channel.takeover", titleVi: TAKEOVER_TITLE_VI, detailVi: TAKEOVER_DETAIL_VI, titleEn: TAKEOVER_TITLE_EN, detailEn: TAKEOVER_DETAIL_EN });
      }
      takenOver = now;
      // A hung zca-js login cannot be cancelled: one critical alert, then a fresh process (the session file stays).
      if (s.reason === CHANNEL_REASONS.loginStuck && !stuckHandled) {
        stuckHandled = true;
        logger.error({}, "Zalo sign-in is stuck; restarting the bot");
        alerts.raise({ level: "critical", key: "channel.login-stuck", titleVi: LOGIN_STUCK_TITLE_VI, detailVi: LOGIN_STUCK_DETAIL_VI, titleEn: LOGIN_STUCK_TITLE_EN, detailEn: LOGIN_STUCK_DETAIL_EN });
        o.requestExit?.(1);
        return;
      }
      // Zalo down for 20 minutes in a row (no network, reconnecting, given up): one critical alert per outage, and one
      // reassuring line when it is back. The keys carry the outage's start, so the hour-long dedupe never swallows the
      // next outage's alert (down → back → down gives three lines).
      if (s.connected) {
        cancelDownTimer?.();
        cancelDownTimer = undefined;
        downSince = undefined;
        if (downAlertKey !== undefined) {
          // warn, not info: Telegram gets warn and above, and whoever read the critical alert must hear it is over.
          raiseFromTemplate("warn", `channel.back:${downAlertKey}`, "channel-back");
          downAlertKey = undefined;
        }
        return;
      }
      if (downSince !== undefined || !NETWORK_DOWN.has((s.reason ?? "").replace(/ \(\d+\)$/, ""))) return;
      const since = clock.now();
      downSince = since;
      cancelDownTimer = clock.setTimer(new Date(since.getTime() + DOWN_ALERT_AFTER_MS), () => {
        cancelDownTimer = undefined;
        if (o.channel.status().connected || downSince !== since) return;
        downAlertKey = since.toISOString();
        logger.warn({}, "Zalo has been disconnected for 20 minutes; the channel keeps retrying");
        raiseFromTemplate("critical", `channel.down:${downAlertKey}`, "channel-needs-sign-in");
      });
    };

    const stopNow = async (): Promise<void> => {
      if (phase === "stopped") return;
      phase = "stopping";
      heartbeat.beat();
      try {
        stopStatusWatch?.();
        cancelDownTimer?.();
        catchUp.stop();
        (channel as Channel & { stop?: () => void }).stop?.();
        await channelStart;
        // Let messages already being handled finish (their replies still need the database), at most 10 s.
        if (!(await pipeline.idle(10_000))) logger.warn({}, "messages still in progress at shutdown were abandoned");
        await scheduler.stop();
        broadcasts.stop();
        await dispatcher.stop();
        await asks.idle();
        await workflows.idle();
        await alerts.flush();
      } catch (err) {
        logger.error({ err: msgOf(err) }, "error while stopping");
      } finally {
        stopAlerts();
        heartbeat.stop();
        heartbeat.beat();
        launcher.close();
        logger.info({}, "bot stopped");
        phase = "stopped";
        dbRef = undefined;
        try {
          theDb3.close();
        } finally {
          if (ownsLog) await logger.close();
          lock.release();
        }
      }
    };
    let stopRun: Promise<void> | undefined;

    return {
      services,
      status,
      start() {
        // After a restore nothing in the older database may go out again (prefer loss over a duplicate).
        const settled = settleAfterRestore(theDb3, dataDir, clock.now(), (at) => plugins.afterRestore(at));
        if (settled) {
          logger.warn({ ...settled.counts }, "restored from a backup: unsent messages, broadcasts, past-due jobs and timers were dropped");
          alerts.raise(settled.alert);
        }
        scheduler.start();
        asks.resume();
        dispatcher.start();
        broadcasts.start();
        phase = "running";
        stopStatusWatch = o.channel.onStatus?.(watchStatus);
        channelStart = channel.start((e) => void pipeline.handle(e)).catch((err: unknown) => {
          logger.error({ err: msgOf(err) }, "channel failed to start");
          if (phase === "running") {
            phase = "needs-attention";
            reasonVi = `Kênh Zalo không khởi động được: ${msgOf(err)}`;
            reasonEn = `The Zalo channel did not start: ${msgOf(err)}`;
            heartbeat.beat();
          }
          alerts.raise({ level: "critical", key: "channel.start", titleVi: "Không kết nối được Zalo", detailVi: `Kênh Zalo không khởi động được: ${msgOf(err)}`, titleEn: "Could not connect to Zalo", detailEn: `The Zalo channel did not start: ${msgOf(err)}` });
        });
        catchUp.start();
        heartbeat.start();
        void maintenance.checkClock().catch((err: unknown) => logger.warn({ err: msgOf(err) }, "clock check failed"));
        logger.info({ version, dryRun: o.dryRun, loaded: features.loaded.length, failed: features.failed.length }, "bot started");
        return Promise.resolve();
      },
      stop() {
        // A second call waits for the stop already under way (the caller may exit the process right after it).
        stopRun ??= stopNow();
        return stopRun;
      },
    };
  } catch (err) {
    heartbeat.stop();
    log?.error({ err: msgOf(err) }, "bot could not start");
    try {
      await alertsRef?.flush();
    } catch {
      // never hide the start-up error
    }
    dbRef = undefined;
    try {
      db?.close();
    } finally {
      if (ownsLog) await log?.close();
      lock.release();
    }
    throw err;
  }
}

/**
 * A throwaway copy of a data folder for `start --dry-run`: the database (backup API), `config/` and `zalo/`. The bot
 * then runs there, so a dry run never writes to the live folder. The caller deletes the folder afterwards.
 */
export async function prepareDryRunDataDir(liveDir: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "linglot-dry-run-"));
  const live = join(liveDir, DB_FILE);
  if (existsSync(live)) {
    mkdirSync(join(dir, "db"), { recursive: true });
    // With no -wal file nothing is waiting to be checkpointed, so the file alone is consistent; copying it avoids
    // opening the live database, which would leave SQLite's -wal/-shm files in the live folder. A running bot has
    // a -wal: then the backup API copies it safely.
    if (existsSync(`${live}-wal`)) await copyDatabase(live, join(dir, DB_FILE));
    else copyFileSync(live, join(dir, DB_FILE));
  }
  for (const sub of ["config", "zalo"]) {
    if (existsSync(join(liveDir, sub))) cpSync(join(liveDir, sub), join(dir, sub), { recursive: true });
  }
  return dir;
}
