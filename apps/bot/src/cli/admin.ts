import { join } from "node:path";
import { backupName, copyOffsite, createBackup, EmailSink, isMoved, isEncryptedBackup, prepareMove, restoreBackup, runDoctor, runSelfTest, type Channel, type Clock, type LoadPackOptions, type MachineConfig, type PackDef } from "@linglot/core";
import { readFileSync } from "node:fs";
import { AdminBindRefusedError, createQrHolder, passwordProblem, PasswordStore, startAdmin, type AdminDeps, type AdminLog, type AdminServer, type QrHolder } from "@linglot/admin";
import type { Host } from "@linglot/host";
import { acquireBotLock, type Bot } from "@linglot/runtime";
import { moveHost, stamp } from "./common.js";

type StartAdminForBotOptions = {
  bot: Bot;
  channel: Channel;
  host: Host;
  machine: MachineConfig;
  dataDir: string;
  clock: Clock;
  version: string;
  fetchImpl: typeof fetch;
  pack: PackDef<unknown>;
  /** The QR holder the Zalo channel's `onQr` writes to. */
  qr: QrHolder;
  /** The pack/assets the self-test uses for the doctor's settings check. */
  loadOptions: () => LoadPackOptions;
  /** 0 picks a free port (tests). */
  port: number;
  /**
   * Called when a restore has finished (or failed after the bot was stopped), or a move is finished: the process must
   * exit, so the launcher starts it again (after a move it idles on MOVED.txt).
   */
  requestRestart: () => void;
  /** The process environment (`LINGLOT_ADMIN_PASSWORD`, `LINGLOT_ADMIN_PASSWORD_FILE`); default `process.env`. */
  env?: Record<string, string | undefined>;
};

/**
 * A first dashboard password from the environment (a server's compose file or a Docker secret), used only while no
 * password is stored: once one is, the page and the console own it. Returns what happened, for the log.
 */
export function initialPassword(configDir: string, env: Record<string, string | undefined>, now: Date): "set" | "kept" | "none" | "too-short" {
  const store = new PasswordStore(configDir);
  if (store.isSet()) return "kept";
  let pw = env.LINGLOT_ADMIN_PASSWORD;
  if (!pw && env.LINGLOT_ADMIN_PASSWORD_FILE) {
    try {
      pw = readFileSync(env.LINGLOT_ADMIN_PASSWORD_FILE, "utf8").replace(/\r?\n$/, "");
    } catch {
      pw = undefined;
    }
  }
  if (!pw) return "none";
  if (passwordProblem(pw, pw) !== undefined) return "too-short";
  store.set(pw, now);
  return "set";
}

/**
 * Starts the admin page for a composed bot. The returned URL holds the access token: it is never logged or printed,
 * and the caller only needs `close`.
 */
export async function startAdminForBot(o: StartAdminForBotOptions): Promise<Pick<AdminServer, "close" | "port">> {
  const { bot, host, machine, dataDir, clock } = o;
  const s = bot.services;
  const email = new EmailSink({
    getSecret: (n) => host.secrets.get(n),
    getRecipients: () => s.settings.effective<{ emailTo: string[] }>("alerts").emailTo,
    log: s.log,
  });
  const deps: AdminDeps = {
    bot, channel: o.channel, secrets: host.secrets, qr: o.qr, dataDir, version: o.version,
    doctor: () =>
      runDoctor({
        dataDir, clock, fetchImpl: o.fetchImpl, hostChecks: () => host.checks(), secrets: host.secrets,
        settingsProblems: async () => (await runSelfTest({ ...o.loadOptions(), dataDir })).overrides,
        ...(machine.backupCopyDir ? { backupCopyDir: machine.backupCopyDir } : {}),
      }),
    featureInfo: (id) => {
      const f = o.pack.features.find((x) => x.id === id);
      return f ? { title: f.title, ...(f.description ? { description: f.description } : {}) } : undefined;
    },
    ...(o.pack.fileAccess ? { fileAccess: () => (o.pack.fileAccess as NonNullable<PackDef["fileAccess"]>)(s.plugins.packServices()) } : {}),
    ...(o.pack.recognizeGroupKind ? { recognizeKind: (name: string) => (o.pack.recognizeGroupKind as NonNullable<PackDef["recognizeGroupKind"]>)(name, s.settings) } : {}),
    // Like the nightly backup, it also makes the encrypted copy for elsewhere when a folder and a password are set.
    backupNow: async () => {
      const name = backupName(clock.now());
      const made = await createBackup({ dataDir, outFile: join(dataDir, "backups", `linglot-manual-${stamp(clock)}.tar.gz`), includeMedia: false, db: s.db, clock, version: o.version, host: machine.host });
      const passphrase = machine.backupCopyDir ? await host.secrets.get("BACKUP_PASSPHRASE") : undefined;
      if (machine.backupCopyDir && passphrase) await copyOffsite({ file: made.file, name, copyDir: machine.backupCopyDir, passphrase });
      return made;
    },
    // Whole-file restore: stop the bot (closes the database, frees the lock), restore under the lock, then ask the
    // process to exit so the launcher starts a fresh bot on the restored data. The page has already checked `file`
    // is a bare name from data/backups.
    restore: async (file, passphrase) => {
      const path = join(dataDir, "backups", file);
      // A missing password is caught before anything stops, so the page keeps working and says what to do.
      const secured = await isEncryptedBackup(path);
      if (secured && !passphrase) throw new Error("Cần mật khẩu của bản sao lưu.");
      // Undoable: the data from just before is kept first, while the database is still open. If that copy cannot be
      // made nothing has changed yet, so the restore is refused and the bot keeps running.
      const kept = `linglot-truoc-khoi-phuc-${stamp(clock)}.tar.gz`;
      let sessionDropped = false;
      await createBackup({ dataDir, outFile: join(dataDir, "backups", kept), includeMedia: false, db: s.db, clock, version: o.version, host: machine.host });
      try {
        await bot.stop();
        const lock = acquireBotLock(dataDir, { startedAt: clock.now().toISOString() });
        try {
          sessionDropped = (await restoreBackup({ clock, file: path, dataDir, force: true, host: moveHost(host), ...(secured && passphrase ? { passphrase } : {}) })).sessionDropped;
        } finally {
          lock.release();
        }
      } finally {
        o.requestRestart();
      }
      return { kept, sessionDropped };
    },
    // The move stops the bot's own work but not the process: the page stays up to hand out the move file (the data
    // folder is unreadable for the person), and `finishMove` disables and stops the service once they have it. Until
    // then the service stays enabled, so after a reboot the launcher serves this page again (MOVED.txt keeps the bot
    // itself from ever running).
    move: async (passphrase) => {
      let file: string | undefined;
      let failure: Error | undefined;
      try {
        file = await prepareMove({ dataDir, db: s.db, host: { ...moveHost(host), disableService: () => Promise.resolve(), stopService: () => Promise.resolve() }, passphrase, includeMedia: true, clock, version: o.version, hostName: machine.host });
      } catch (err) {
        failure = err instanceof Error ? err : new Error(String(err));
      }
      // Once MOVED.txt exists this bot must not keep working, even when disabling the service failed after it.
      if (isMoved(dataDir)) {
        try {
          await bot.stop();
        } catch (err) {
          // The move's own result or error stays what the page reports; this one needs Tri at once.
          s.log.error({ err: err instanceof Error ? err.message : String(err) }, "the bot could not be stopped after the move was marked");
          try {
            s.alerts.raise({ level: "critical", key: "move.stop-failed", titleVi: "Chuyển máy: bot cũ chưa dừng được", detailVi: "Đã đánh dấu chuyển máy nhưng bot trên máy cũ chưa dừng được. Đừng cài bot ở máy mới; Tri cần xem máy cũ ngay.", titleEn: "Machine move: the old bot has not stopped", detailEn: "The move is marked but the bot on the old computer has not stopped. Do not install the bot on the new computer; Tri needs to look at the old one now." });
          } catch {
            // the log line above still says it
          }
        }
      }
      if (failure !== undefined) throw failure;
      return file as string;
    },
    finishMove: async () => {
      try {
        await switchOffForGood(host);
      } finally {
        o.requestRestart();
      }
    },
    ...(machine.host === "linux-docker" ? { container: true } : {}),
    sendSupport: (m) => email.sendFile({ subject: m.subjectVi, text: m.textVi, file: m.file, filename: m.file.split(/[\\/]/).pop() ?? "bao-loi.zip" }),
  };
  const env = o.env ?? process.env;
  const first = initialPassword(join(dataDir, "config"), env, clock.now());
  if (first === "set") s.log.info({}, "dashboard password set from the environment");
  if (first === "too-short") s.log.warn({}, "LINGLOT_ADMIN_PASSWORD is shorter than 8 characters and was not used");
  const common = { port: o.port, tokenFile: join(dataDir, "config", "admin-token"), deps, clock, log: s.log, publicHosts: machine.adminHosts ?? [], trustedProxies: machine.trustedProxies ?? [] };
  const bindHost = machine.adminHost ?? "127.0.0.1";
  let srv: AdminServer;
  try {
    srv = await startAdmin({ ...common, host: bindHost });
  } catch (err) {
    if (!(err instanceof AdminBindRefusedError)) throw err;
    // Never open the page to the network without a password: it listens on this machine only and says why.
    s.log.error({ host: bindHost }, "admin page refused to listen beyond this machine without a password; listening on 127.0.0.1");
    try {
      s.alerts.raise({
        level: "critical", key: "admin.no-password",
        titleVi: "Bảng điều khiển chưa mở ra ngoài: chưa có mật khẩu", detailVi: `Máy được đặt mở Bảng điều khiển ở ${bindHost} nhưng chưa có mật khẩu, nên trang chỉ mở trên chính máy. Đặt mật khẩu (docker compose exec -it linglot node bot.mjs admin set-password, hoặc biến LINGLOT_ADMIN_PASSWORD) rồi khởi động lại.`,
        titleEn: "The dashboard is not open to the network: no password yet", detailEn: `The machine is set to open the dashboard on ${bindHost}, but there is no password, so the page listens on this machine only. Set a password (docker compose exec -it linglot node bot.mjs admin set-password, or the LINGLOT_ADMIN_PASSWORD variable), then restart.`,
      });
    } catch {
      // the log line above still says it
    }
    srv = await startAdmin({ ...common, host: "127.0.0.1" });
  }
  return { close: () => srv.close(), port: srv.port };
}

/**
 * The admin page of a bot started on a data folder marked MOVED.txt: no bot runs, the page only hands out the move
 * file and stops the service ("Tắt hẳn bot trên máy này"). This is how the file stays reachable when the old machine
 * restarted before it was downloaded (for example after disabling the service failed).
 */
export async function startMovedAdmin(o: { host: Host; dataDir: string; clock: Clock; version: string; port: number; log: AdminLog; finished: () => void }): Promise<Pick<AdminServer, "close" | "port">> {
  const status = (): ReturnType<AdminDeps["bot"]["status"]> => ({
    phase: "stopped", version: o.version, pid: process.pid, dryRun: false, channel: { connected: false }, queue: { queued: 0, drafts: 0 }, features: { loaded: [], failed: [] },
  });
  // In moved mode the server only renders the move page, the download and the stop button: nothing else of the bot is used.
  const deps = {
    bot: { status, services: {} },
    channel: {},
    secrets: o.host.secrets,
    qr: createQrHolder(o.clock),
    dataDir: o.dataDir,
    version: o.version,
    doctor: () => Promise.resolve([]),
    backupNow: () => Promise.reject(new Error("moved")),
    finishMove: async () => {
      try {
        await switchOffForGood(o.host);
      } finally {
        o.finished();
      }
    },
  } as unknown as AdminDeps;
  const srv = await startAdmin({ port: o.port, host: "127.0.0.1", tokenFile: join(o.dataDir, "config", "admin-token"), deps, clock: o.clock, log: o.log });
  return { close: () => srv.close(), port: srv.port };
}

/**
 * "Tắt hẳn bot trên máy này": the service no longer starts with Windows, then stops (last: it may end this process).
 * It stops even when disabling failed; that error is then reported (the page says to restart the computer once).
 */
async function switchOffForGood(host: Host): Promise<void> {
  const h = moveHost(host);
  let failed: Error | undefined;
  try {
    await h.disableService();
  } catch (err) {
    failed = err instanceof Error ? err : new Error("disabling the service failed");
  }
  await h.stopService();
  if (failed !== undefined) throw failed;
}

export { createQrHolder };
