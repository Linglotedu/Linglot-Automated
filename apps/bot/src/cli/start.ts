import { isMoved, loadMachineConfig, type Channel } from "@linglot/core";
import { BotRefusedError, compose, MOVED_MESSAGE_VI } from "@linglot/runtime";
import { FakeChannel } from "@linglot/testkit";
import { fileLog, type Command } from "./common.js";

/**
 * `start [--dry-run] [--fake-channel] [--i-stopped-production]`: runs the bot until it is told to stop.
 * Exit 2 when it refuses to run here (moved data folder, another bot on the same data).
 */
export const start: Command = async (env, { flags, dataDir }) => {
  if (isMoved(dataDir)) {
    env.err(MOVED_MESSAGE_VI);
    return 2;
  }
  const machine = loadMachineConfig(dataDir);
  const host = env.createHost(machine);
  const log = fileLog(dataDir, env.clock);
  let channel: Channel;
  try {
    channel = flags["fake-channel"]
      ? new FakeChannel({ clock: env.clock })
      : env.createChannel({ machine, log, clock: env.clock, allowProductionInDev: flags["i-stopped-production"] === true });
  } catch (err) {
    await log.close();
    throw err;
  }
  let bot;
  try {
    bot = await compose({
      dataDir, root: env.root, host, channel, clock: env.clock, dryRun: flags["dry-run"] === true, pack: env.pack, assetsRoot: env.assetsRoot,
      version: env.version, fetchImpl: env.fetchImpl, log,
      ...(env.ai ? { ai: env.ai } : {}), ...(env.launcher ? { launcher: env.launcher } : {}),
    });
  } catch (err) {
    await log.close();
    if (err instanceof BotRefusedError) {
      env.err(err.messageVi);
      return 2;
    }
    throw err;
  }
  await bot.start();
  const s = bot.status();
  env.out(`Bot Linglot ${s.version} đang chạy${s.dryRun ? " (chạy thử: không gửi gì)" : ""}${flags["fake-channel"] ? " với kênh giả" : ""}. ${s.features.loaded.length} tính năng đã nạp${s.features.failed.length ? `, ${s.features.failed.length} lỗi` : ""}.`);
  for (const f of s.features.failed) env.err(`✗ ${f.id}: ${f.reasonVi}`);
  await env.waitForShutdown();
  env.out("Đang dừng bot…");
  await bot.stop();
  await log.close();
  return 0;
};
