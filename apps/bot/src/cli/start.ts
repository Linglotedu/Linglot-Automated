import { rm } from "node:fs/promises";
import { join } from "node:path";
import { HEARTBEAT_STALE_MS, heartbeatAgeMs, isMoved, writeFailedHeartbeat, type Channel, type MachineConfig } from "@linglot/core";
import { compose, loadMachineConfigVi, lockHolder, MOVED_MESSAGE_VI, prepareDryRunDataDir, startExitCode, startFailureVi } from "@linglot/runtime";
import { createQrHolder, startAdminForBot } from "./admin.js";
import { fileLog, loadOptions, type Command } from "./common.js";

export const DRY_RUN_REFUSED_VI = "Bot thật đang chạy — dừng bot trước khi chạy thử, hoặc dùng --fake-channel";

/**
 * `start [--dry-run] [--fake-channel] [--i-stopped-production]`: runs the bot until it is told to stop.
 * Exit codes: 2 the data folder was moved (the launcher idles), 3 another bot holds the lock (the launcher retries
 * after its back-off), 1 any other start-up failure (`health.json` says why, in Vietnamese).
 * `--dry-run` always runs on a throwaway copy of the data folder: the live folder is never written.
 */
export const start: Command = async (env, { flags, dataDir: liveDir }) => {
  const dryRun = flags["dry-run"] === true;
  if (isMoved(liveDir)) {
    env.err(MOVED_MESSAGE_VI);
    if (!dryRun) writeFailedHeartbeat(join(liveDir, "health.json"), { at: env.clock.now(), reasonVi: MOVED_MESSAGE_VI, version: env.version });
    return 2;
  }
  if (dryRun && !flags["fake-channel"]) {
    // A dry run with the real channel signs in with a copy of the live session: never beside the real bot.
    const now = env.clock.now();
    const age = heartbeatAgeMs(join(liveDir, "health.json"), now);
    if (lockHolder(liveDir, { now }) || (age !== undefined && age < HEARTBEAT_STALE_MS)) {
      env.err(DRY_RUN_REFUSED_VI);
      return 3;
    }
  }
  const dataDir = dryRun ? await prepareDryRunDataDir(liveDir) : liveDir;
  const log = fileLog(dataDir, env.clock);
  const cleanup = async (): Promise<void> => {
    await log.close();
    if (dryRun) await rm(dataDir, { recursive: true, force: true });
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
    writeFailedHeartbeat(join(dataDir, "health.json"), { at: env.clock.now(), reasonVi, version: env.version });
    env.err(reasonVi);
    await cleanup();
    return 1;
  }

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
      version: env.version, fetchImpl: env.fetchImpl, log,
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
  let admin: Awaited<ReturnType<typeof startAdminForBot>> | undefined;
  let restartNow: () => void = () => {};
  const restart = new Promise<void>((resolve) => {
    restartNow = () => void setTimeout(resolve, 1500);
  });
  const adminPort = env.adminPort === undefined ? machine.adminPort : env.adminPort;
  if (!dryRun && adminPort !== false && channelUsed) {
    try {
      admin = await startAdminForBot({
        bot, channel: channelUsed, host: env.createHost(machine), machine: bot.services.machine, dataDir, clock: env.clock, version: env.version, fetchImpl: env.fetchImpl,
        pack: env.pack, qr: env.qr ?? createQrHolder(env.clock), loadOptions: () => loadOptions(env), port: adminPort, requestRestart: restartNow,
      });
    } catch (err) {
      log.warn({ err }, "admin page could not start");
      env.err("Bảng điều khiển không khởi động được (cổng đang bị dùng?). Bot vẫn chạy.");
    }
  }
  // The launcher can ask the bot to stop over IPC (it must not restart it afterwards: the exit code is 0 either way).
  const stopRequested = new Promise<void>((resolve) => void bot.services.launcher.onStop(resolve));
  await Promise.race([env.waitForShutdown(), restart, stopRequested]);
  env.out("Đang dừng bot…");
  await admin?.close();
  await bot.stop();
  await cleanup();
  return 0;
};
