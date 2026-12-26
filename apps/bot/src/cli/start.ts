import { rm } from "node:fs/promises";
import { join } from "node:path";
import { HEARTBEAT_STALE_MS, heartbeatAgeMs, isMoved, writeFailedHeartbeat, type Channel, type MachineConfig } from "@linglot/core";
import { bridgeHealth, bridgeSocket, takeAccount } from "@linglot/channel-zalo";
import { acquireBotLock, BotLockedError, compose, type BotLock, loadMachineConfigVi, lockHolder, MOVED_MESSAGE_EN, MOVED_MESSAGE_VI, prepareDryRunDataDir, startExitCode, startFailureEn, startFailureVi } from "@linglot/runtime";
import { createQrHolder, startAdminForBot, startMovedAdmin } from "./admin.js";
import { startAdminWithRetry } from "./admin-retry.js";
import { fileLog, loadOptions, type Command } from "./common.js";

export const DRY_RUN_REFUSED_VI = "Bot thật đang chạy — dừng bot trước khi chạy thử, hoặc dùng --fake-channel";
export const ACCOUNT_HELD_VI = "Tài khoản Zalo đang được chương trình linglot-zalo giữ (hoặc không hỏi được nó), nên bot không tự đăng nhập. Chạy bot với LINGLOT_ZALO_BRIDGE=1, hoặc dừng linglot-zalo trước.";
const ACCOUNT_HELD_EN = "The program linglot-zalo holds the Zalo account (or could not be asked), so the bot does not sign in itself. Run the bot with LINGLOT_ZALO_BRIDGE=1, or stop linglot-zalo first.";

/**
 * `start [--dry-run] [--fake-channel] [--i-stopped-production]`: runs the bot until it is told to stop.
 * Exit codes: 2 the data folder was moved, 3 another bot holds the lock or the Zalo account, 1 any other start-up failure (`health.json` says why, in Vietnamese).
 * `--dry-run` always runs on a throwaway copy of the data folder: the live folder is never written, except that a dry
 * run on the real channel holds the live `bot.lock` until it ends, so the real bot cannot sign in beside it.
 * Never two sign-ins: beside a `zalo-bridge` that uses the account there is no dry run on the real channel, and a bot that holds
 * its connection itself first has it leave the account.
 */
export const start: Command = async (env, { flags, dataDir: liveDir }) => {
  const dryRun = flags["dry-run"] === true;
  const zalo = { socketPath: bridgeSocket(liveDir), clock: env.clock };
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
      await Promise.race([env.waitForShutdown(), finished]);
      await admin.close();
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
    // the live lock for its whole run, so a real bot started meanwhile is refused with exit 3 instead of signing in to the same account.
    const now = env.clock.now();
    const age = heartbeatAgeMs(join(liveDir, "health.json"), now);
    const held = env.bridged === true || (await bridgeHealth(zalo).then((h) => h?.signedIn === true, () => true));
    if (held || lockHolder(liveDir, { now }) || (age !== undefined && age < HEARTBEAT_STALE_MS)) {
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
    machine = loadMachineConfigVi(dataDir);
  } catch (err) {
    const reasonVi = startFailureVi(err);
    log.error({ err: err instanceof Error ? err.message : String(err) }, "machine config could not be read");
    writeFailedHeartbeat(join(dataDir, "health.json"), { at: env.clock.now(), reasonVi, reasonEn: startFailureEn(err), version: env.version });
    env.err(reasonVi);
    await cleanup();
    return 1;
  }

  // The bot's own request to end (a hung Zalo login): Docker restarts it like a crash.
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
      dataDir, host, channel, clock: env.clock, dryRun, pack: env.pack, assetsRoot: env.assetsRoot,
      version: env.version, fetchImpl: env.fetchImpl, log,
      // A hung sign-in ends with the process that holds it.
      ...(env.bridged ? {} : { requestExit: (code: number) => exitNow(code) }),
      ...(env.ai ? { ai: env.ai } : {}),
    });
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, "bot could not start");
    env.err(startFailureVi(err));
    await cleanup();
    return startExitCode(err);
  }
  if (!env.bridged && !dryRun && !flags["fake-channel"] && !(await takeAccount(zalo).catch(() => false))) {
    log.error({}, "another program holds the Zalo account; not signing in");
    env.err(ACCOUNT_HELD_VI);
    await bot.stop();
    writeFailedHeartbeat(join(dataDir, "health.json"), { at: env.clock.now(), reasonVi: ACCOUNT_HELD_VI, reasonEn: ACCOUNT_HELD_EN, version: env.version });
    await cleanup();
    return 3;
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
  await Promise.race([env.waitForShutdown(), restart, exitRequested]);
  env.out("Đang dừng bot…");
  await admin?.close();
  await bot.stop();
  await cleanup();
  // A bot that moved this machine's data away ends with 2.
  if (!dryRun && isMoved(liveDir)) return 2;
  return exitCode;
};
