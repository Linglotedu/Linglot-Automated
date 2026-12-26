import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createBackup, DB_FILE, isEncryptedBackup, loadMachineConfig, openDatabase, prepareMove, restoreBackup } from "@linglot/core";
import { bridgeSocket, signOutBridge } from "@linglot/channel-zalo";
import { acquireBotLock, BotLockedError } from "@linglot/runtime";
import { moveHost, stamp, type Command } from "./common.js";

/**
 * `backup [--media] [--for-move]`: a manual backup to `data/backups/linglot-manual-<time>.tar.gz` (the nightly
 * pruning leaves it alone). `--for-move` asks for a passphrase, packs the secrets into an encrypted archive, marks
 * the folder MOVED and stops and disables the service (§7.8).
 */
export const backup: Command = async (env, { flags, dataDir }) => {
  const dbFile = join(dataDir, DB_FILE);
  if (!existsSync(dbFile)) {
    env.err(`Chưa có cơ sở dữ liệu trong ${dataDir}; không có gì để sao lưu.`);
    return 1;
  }
  const machine = loadMachineConfig(dataDir);
  const host = env.createHost(machine);
  const db = openDatabase(dbFile);
  try {
    if (flags["for-move"]) {
      const passphrase = await env.askSecret("Mật khẩu cho bản chuyển máy (ít nhất 8 ký tự, ghi lại cẩn thận): ");
      const file = await prepareMove({ dataDir, db, host: moveHost(host), passphrase, includeMedia: flags.media !== false, clock: env.clock, version: env.version, hostName: machine.host });
      env.out(`Đã tạo bản chuyển máy: ${file}`);
      env.out("Thư mục dữ liệu ở máy này đã được đánh dấu MOVED; bot sẽ không chạy lại ở đây.");
      try {
        await signOutBridge({ socketPath: bridgeSocket(dataDir), clock: env.clock });
      } catch {
        env.err("Chưa chắc chương trình linglot-zalo đã rời tài khoản Zalo: dừng nó trước khi chạy bot ở máy mới.");
        return 1;
      }
      return 0;
    }
    mkdirSync(join(dataDir, "backups"), { recursive: true });
    const out = join(dataDir, "backups", `linglot-manual-${stamp(env.clock)}.tar.gz`);
    const r = await createBackup({ dataDir, outFile: out, includeMedia: flags.media === true, db, clock: env.clock, version: env.version, host: machine.host });
    env.out(`Đã sao lưu: ${r.file} (${Math.ceil(r.bytes / 1024)} KB).`);
    return 0;
  } finally {
    db.close();
  }
};

/** `restore <file> [--force]`: the bot must be stopped. Asks for the passphrase of an encrypted archive. */
export const restore: Command = async (env, { flags, positionals, dataDir }) => {
  const file = positionals[0];
  if (!file) {
    env.err("Cần chỉ ra tệp sao lưu: restore <tệp>");
    return 1;
  }
  // Hold the lock for the whole restore, so the bot cannot start on a half-restored folder.
  let lock;
  try {
    lock = acquireBotLock(dataDir, { startedAt: env.clock.now().toISOString() });
  } catch (err) {
    if (err instanceof BotLockedError) {
      env.err(`Bot đang chạy (tiến trình ${err.pid}); dừng bot trước khi khôi phục.`);
      return 3;
    }
    throw err;
  }
  try {
    // The restored session is read at the next sign-in; a program that is still signed in would write over it.
    await signOutBridge({ socketPath: bridgeSocket(dataDir), clock: env.clock });
    const machine = loadMachineConfig(dataDir);
    const host = env.createHost(machine);
    const passphrase = (await isEncryptedBackup(file)) ? await env.askSecret("Mật khẩu của bản sao lưu: ") : undefined;
    const r = await restoreBackup({ clock: env.clock, file, dataDir, force: flags.force === true, host: moveHost(host), ...(passphrase !== undefined ? { passphrase } : {}) });
    env.out(`Đã khôi phục ${file} vào ${dataDir}.`);
    if (r.sessionDropped) env.out("Bản sao lưu từ máy khác: phiên Zalo không được mang sang. Tắt hẳn bot ở máy cũ rồi quét mã QR. / A backup from another computer: the Zalo session was not brought over. Switch the old bot off, then scan the QR code.");
    return 0;
  } finally {
    lock.release();
  }
};
