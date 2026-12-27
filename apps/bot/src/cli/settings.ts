import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { AuditLog, DB_FILE, isMoved, loadMachineConfig, openDatabase, SettingsRegistry } from "@linglot/core";
import { acquireBotLock, BotLockedError } from "@linglot/runtime";
import { MOVED_FOLDER_VI } from "./admin-client.js";
import type { Command } from "./common.js";

const USAGE = `Cách dùng:
  settings set <phạm vi.đường dẫn> <giá trị> [--class <lớp>]   (ví dụ: settings set ai.dailyUsd 10)
  settings reset <phạm vi.đường dẫn> [--class <lớp>]           (ví dụ: settings reset archive.familyText)`;

/**
 * `settings set <scope.path> <value> [--class <id>]`: stores a value of its own, for every class or for one, also where the admin page
 * offers none; only through the running bot, which checks it.
 *
 * `settings reset <scope.path> [--class <id>]`: Tri's way to remove a stored override the admin page does not reset
 * (read-only or unlabelled settings). Through the running bot's admin API when it runs (audited, job times
 * recomputed at once); otherwise directly in the database under the bot lock. Audited as actor `cli`.
 */
export const settings: Command = async (env, { flags, positionals, dataDir }) => {
  const [sub, target, text] = positionals;
  const dot = target?.indexOf(".") ?? -1;
  if ((sub !== "reset" && (sub !== "set" || text === undefined)) || target === undefined || dot < 1 || dot === target.length - 1) {
    env.err(USAGE);
    return 64;
  }
  const scope = target.slice(0, dot);
  const path = target.slice(dot + 1);
  const classId = typeof flags.class === "string" ? flags.class : "";
  const name = `${target}${classId ? ` (lớp ${classId})` : ""}`;

  const machine = loadMachineConfig(dataDir);
  if (text !== undefined && sub === "set") {
    const r = await env.adminClient(machine).setSetting(scope, path, classId, text);
    if (r.state === "ok") {
      env.out(`Đã đặt ${name}: ${JSON.stringify(r.value)} (trước đó: ${JSON.stringify(r.old)}).`);
      return 0;
    }
    env.err(r.state === "invalid" ? r.error : r.state === "moved" ? MOVED_FOLDER_VI : r.state === "down" ? "Bot không chạy nên chưa đổi được cài đặt; chạy bot rồi làm lại." : `Bot đang chạy nhưng từ chối yêu cầu (HTTP ${r.status}).`);
    return r.state === "moved" ? 2 : 1;
  }
  const answer = await env.adminClient(machine).resetSetting(scope, path, classId);
  if (answer.state === "ok") {
    env.out(`Đã đặt lại ${name} về mặc định (trước đó: ${JSON.stringify(answer.old)}).`);
    return 0;
  }
  if (answer.state === "missing") {
    env.err(`Không có giá trị riêng nào cho ${name}.`);
    return 1;
  }
  if (answer.state === "moved") {
    env.err(MOVED_FOLDER_VI);
    return 2;
  }
  if (answer.state === "refused") {
    env.err(`Bot đang chạy nhưng từ chối yêu cầu (HTTP ${answer.status}).`);
    return 1;
  }

  // No bot answers: change the database itself, holding the lock so no bot starts meanwhile. Never on a moved folder.
  if (isMoved(dataDir)) {
    env.err("Thư mục dữ liệu này đã chuyển sang máy khác (có MOVED.txt); không đổi cài đặt ở đây. Đổi trên máy mới.");
    return 2;
  }
  const dbFile = join(dataDir, DB_FILE);
  if (!existsSync(dbFile)) {
    env.err(`Chưa có cơ sở dữ liệu trong ${dataDir}.`);
    return 1;
  }
  let lock;
  try {
    lock = acquireBotLock(dataDir, { startedAt: env.clock.now().toISOString() });
  } catch (err) {
    if (err instanceof BotLockedError) {
      env.err(`Bot đang chạy (tiến trình ${err.pid}) nhưng Bảng điều khiển không trả lời; thử lại sau.`);
      return 3;
    }
    throw err;
  }
  const db = openDatabase(dbFile);
  try {
    const registry = new SettingsRegistry(db, { now: () => env.clock.now(), logger: { warn: () => {} } });
    const row = registry.overrides().find((o) => o.scope === scope && o.path === path && o.classId === classId);
    if (!row) {
      env.err(`Không có giá trị riêng nào cho ${name}.`);
      return 1;
    }
    registry.clearOverride(scope, path, classId === "" ? undefined : classId);
    new AuditLog(db).write({
      id: randomUUID(), at: env.clock.now(), correlationId: randomUUID(), actor: "cli", action: "settings.change",
      args: { scope, path, ...(classId ? { classId } : {}), old: row.value, new: null }, status: "done", reason: "bot settings reset",
    });
    // The scheduler reads its times again when the bot starts, so a changed time applies then.
    env.out(`Đã đặt lại ${name} về mặc định (trước đó: ${JSON.stringify(row.value)}). Có hiệu lực khi bot chạy lại.`);
    return 0;
  } finally {
    db.close();
    lock.release();
  }
};
