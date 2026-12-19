import { channelContractChecks, type CheckResult } from "@linglot/core";
import type { AdminDeps } from "./deps.js";
import { msgOf } from "./ctx.js";
import { backupFiles, lastSendAt } from "./status-model.js";

export type ApiReply = { status: number; body: unknown };

/** `GET /api/status`: the bot's status plus the launcher's update state. */
export function apiStatus(deps: AdminDeps): ApiReply {
  const s = deps.bot.status();
  const sent = lastSendAt(deps.bot.services.db);
  const backup = backupFiles(deps.dataDir)[0];
  return {
    status: 200,
    body: {
      ...s,
      adminVersion: deps.version,
      lastSendAt: sent ? sent.toISOString() : null,
      lastBackupAt: backup ? backup.at.toISOString() : null,
      launcher: { connected: deps.bot.services.launcher.connected, update: deps.bot.services.launcher.lastStatus() ?? null },
    },
  };
}

/** One contract run at a time per server (the key is the deps object). */
const running = new WeakMap<AdminDeps, Promise<CheckResult[]>>();

/** `GET /api/check`: the read-only channel contract against the live channel. Never sends; one run at a time. */
export async function apiCheck(deps: AdminDeps): Promise<ApiReply> {
  try {
    let run = running.get(deps);
    if (!run) {
      run = channelContractChecks(deps.channel, { canSend: false }).finally(() => running.delete(deps));
      running.set(deps, run);
    }
    return { status: 200, body: { results: await run } };
  } catch (err) {
    return { status: 500, body: { error: msgOf(err) } };
  }
}

export function apiLauncher(deps: AdminDeps, what: "update" | "rollback"): ApiReply {
  // In a container the image is the version: a new one comes from `docker compose pull`, never from the bot.
  if (deps.container) return { status: 409, body: { ok: false, error: "container: update the image instead" } };
  const link = deps.bot.services.launcher;
  const ok = what === "update" ? link.requestUpdate() : link.requestRollback();
  return ok ? { status: 202, body: { ok: true } } : { status: 503, body: { ok: false, error: "no launcher" } };
}
