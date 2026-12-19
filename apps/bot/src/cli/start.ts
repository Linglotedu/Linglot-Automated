import { rm } from "node:fs/promises";
import { join } from "node:path";
import { HEARTBEAT_STALE_MS, heartbeatAgeMs, isMoved, TelegramSink, writeFailedHeartbeat, type Channel, type MachineConfig } from "@linglot/core";
import { acquireBotLock, BotLockedError, CONFIG_LOST_EN, CONFIG_LOST_VI, compose, type BotLock, createLauncherLink, installedTree, loadMachineConfigVi, lockHolder, MOVED_MESSAGE_EN, MOVED_MESSAGE_VI, prepareDryRunDataDir, startExitCode, startFailureEn, startFailureVi } from "@linglot/runtime";
import { createQrHolder, startAdminForBot, startMovedAdmin } from "./admin.js";
import { startAdminWithRetry } from "./admin-retry.js";
import { fileLog, loadOptions, type Command } from "./common.js";

export const DRY_RUN_REFUSED_VI = "Bot thật đang chạy — dừng bot trước khi chạy thử, hoặc dùng --fake-channel";

/**
 * `start [--dry-run] [--fake-channel] [--i-stopped-production]`: runs the bot until it is told to stop.
 * Exit codes: 2 the data folder was moved (the launcher idles), 3 another bot holds the lock (the launcher retries
 * after its back-off), 1 any other start-up failure (`health.json` says why, in Vietnamese).
 * `--dry-run` always runs on a throwaway copy of the data folder: the live folder is never written, except that a dry
 * run on the real channel holds the live `bot.lock` until it ends, so the real bot cannot sign in beside it.
 */
export const start: Command = async (env, { flags, dataDir: liveDir }) => {
  const dryRun = flags["dry-run"] === true;
  if (isMoved(liveDir)) {
    env.err(MOVED_MESSAGE_VI);
    if (dryRun) return 2;
    writeFailedHeartbeat(join(liveDir, "health.json"), { at: env.clock.now(), reasonVi: MOVED_MESSAGE_VI, reasonEn: MOVED_MESSAGE_EN, version: env.version });
    // No bot runs here any more, but the page stays up so the move file can still be downloaded (exit 2 afterwards).
    let machine: MachineConfig | undefined;
    try {
      machine = loadMachineConfigVi(liveDir);
    } catch {
      return 2;
    }
    const port = env.adminPort === undefined ? machine.adminPort : env.adminPort;
    if (port === false) return 2;
    const log = fileLog(liveDir, env.clock);
    let finish: () => void = () => {};
    const finished = new Promise<void>((resolve) => (finish = resolve));
    try {
      const admin = await startMovedAdmin({ host: env.createHost(machine), dataDir: liveDir, clock: env.clock, version: env.version, port, log, finished: () => void setTimeout(finish, 1500) }); // the page answers before it closes
      const link = env.launcher ?? createLauncherLink();
      const stopRequested = new Promise<void>((resolve) => void link.onStop(resolve));
      await Promise.race([env.waitForShutdown(), finished, stopRequested]);
      await admin.close();
      link.close();
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : String(err) }, "moved-mode admin page could not start");
    } finally {
      await log.close();
    }
    return 2;
  }
  let liveLock: BotLock | undefined;
  if (dryRun && !flags["fake-channel"]) {
    // A dry run with the real channel signs in with a copy of the live session: never beside the real bot. It holds
    // the live lock for its whole run, so a real bot started meanwhile (by the launcher after a back-off, or a
    // repaired service) is refused with exit 3 instead of signing in to the same account.
    const now = env.clock.now();
    const age = heartbeatAgeMs(join(liveDir, "health.json"), now);
    if (lockHolder(liveDir, { now }) || (age !== undefined && age < HEARTBEAT_STALE_MS)) {
      env.err(DRY_RUN_REFUSED_VI);
      return 3;
    }
    try {
      liveLock = acquireBotLock(liveDir, { startedAt: now.toISOString() });
    } catch (err) {
      if (!(err instanceof BotLockedError)) throw err;
      env.err(DRY_RUN_REFUSED_VI);
      return 3;
    }
  }
  const dataDir = dryRun ? await prepareDryRunDataDir(liveDir) : liveDir;
  const log = fileLog(dataDir, env.clock);
  const cleanup = async (): Promise<void> => {
    await log.close();
    if (dryRun) await rm(dataDir, { recursive: true, force: true });
    liveLock?.release();
  };
  if (dryRun) {
    env.out(`Chạy thử trên bản sao dữ liệu: ${dataDir} (thư mục dữ liệu thật không bị ghi; bản sao bị xóa khi dừng).`);
    log.info({ copy: dataDir }, "dry run on a copy of the data folder");
  }

  let machine: MachineConfig;
  try {
    machine = loadMachineConfigVi(dataDir, env.root);
  } catch (err) {
    const reasonVi = startFailureVi(err);
    log.error({ err: err instanceof Error ? err.message : String(err) }, "machine config could not be read");
    writeFailedHeartbeat(join(dataDir, "health.json"), { at: env.clock.now(), reasonVi, reasonEn: startFailureEn(err), version: env.version });
    env.err(reasonVi);
    if (!dryRun && installedTree(env.root)) {
      // On the production PC the keys are in its encrypted store whatever machine.yaml says: tell Tri straight away.
      const host = env.createHost({ host: "windows-service", adminPort: 47800, testMode: false, testAllowList: [], releaseRepo: "linglotedu/Linglot-Automated", admins: [], dataDir });
      try {
        await new TelegramSink({ getSecret: (n) => host.secrets.get(n), log, fetchImpl: env.fetchImpl }).send({
          level: "critical", key: "config.lost", at: env.clock.now(),
          titleVi: "Bot không chạy: tệp cấu hình máy bị mất hoặc trống", detailVi: CONFIG_LOST_VI,
          titleEn: "The bot does not run: the machine's configuration file is missing or empty", detailEn: CONFIG_LOST_EN,
        });
      } catch (sendErr) {
        log.warn({ err: sendErr instanceof Error ? sendErr.message : String(sendErr) }, "config alert could not be sent");
      }
    }
    await cleanup();
    return 1;
  }

  // The bot's own request to end (a hung Zalo login): the launcher restarts it like a crash.
  let exitCode = 0;
  let exitNow: (code: number) => void = () => {};
  const exitRequested = new Promise<void>((resolve) => {
    exitNow = (code) => {
      exitCode = code;
      resolve();
    };
  });
  let bot;
  let channelUsed: Channel | undefined;
  try {
    const host = env.createHost(machine);
    let channel: Channel;
    if (flags["fake-channel"]) {
      // Loaded only here, from the entry that does not pull in the test runner.
      const { FakeChannel } = await import("@linglot/testkit/fakes");
      channel = new FakeChannel({ clock: env.clock });
    } else {
      channel = env.createChannel({ machine, log, clock: env.clock, allowProductionInDev: flags["i-stopped-production"] === true });
    }
    channelUsed = channel;
    bot = await compose({
      dataDir, root: env.root, host, channel, clock: env.clock, dryRun, pack: env.pack, assetsRoot: env.assetsRoot,
      version: env.version, fetchImpl: env.fetchImpl, log, requestExit: (code) => exitNow(code),
      ...(env.ai ? { ai: env.ai } : {}), ...(env.launcher ? { launcher: env.launcher } : {}),
    });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, "bot could not start");
    env.err(startFailureVi(err));
    await cleanup();
    return startExitCode(err);
  }
  await bot.start();
  const s = bot.status();
  env.out(`Bot Linglot ${s.version} đang chạy${s.dryRun ? " (chạy thử: không gửi gì)" : ""}${flags["fake-channel"] ? " với kênh giả" : ""}. ${s.features.loaded.length} tính năng đã nạp${s.features.failed.length ? `, ${s.features.failed.length} lỗi` : ""}.`);
  for (const f of s.features.failed) env.err(`✗ ${f.id}: ${f.reasonVi}`);
  // The admin page (never on a dry run: that runs on a throwaway copy). The URL holds the token and is not logged.
  let admin: { close(): Promise<void> } | undefined;
  let restartNow: () => void = () => {};
  const restart = new Promise<void>((resolve) => {
    restartNow = () => void setTimeout(resolve, 1500);
  });
  const adminPort = env.adminPort === undefined ? machine.adminPort : env.adminPort;
  if (!dryRun && adminPort !== false && channelUsed) {
    const channelForAdmin = channelUsed;
    const qr = env.qr ?? createQrHolder(env.clock);
    const running = bot;
    const page = await startAdminWithRetry({
      port: adminPort, clock: env.clock, log, raise: (a) => running.services.alerts.raise(a),
      start: () => startAdminForBot({
        bot: running, channel: channelForAdmin, host: env.createHost(machine), machine: running.services.machine, dataDir, clock: env.clock, version: env.version, fetchImpl: env.fetchImpl,
        pack: env.pack, qr, loadOptions: () => loadOptions(env), port: adminPort, requestRestart: restartNow,
      }),
    });
    admin = page;
    if (page.current() === undefined) env.err("Bảng điều khiển không khởi động được (cổng đang bị dùng?). Bot vẫn chạy và thử lại mỗi phút.");
  }
  // The launcher can ask the bot to stop over IPC (it must not restart it afterwards: the exit code is 0 either way).
  const stopRequested = new Promise<void>((resolve) => void bot.services.launcher.onStop(resolve));
  await Promise.race([env.waitForShutdown(), restart, stopRequested, exitRequested]);
  env.out("Đang dừng bot…");
  await admin?.close();
  await bot.stop();
  await cleanup();
  // A bot that moved this machine's data away ends with 2, so the launcher idles instead of starting it again.
  if (!dryRun && isMoved(liveDir)) return 2;
  return exitCode;
};
