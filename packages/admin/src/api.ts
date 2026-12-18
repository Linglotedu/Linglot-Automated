import { channelContractChecks, type CheckResult } from "@linglot/core";
import type { AdminDeps } from "./deps.js";
import { backupFiles } from "./status-model.js";

export type ApiReply = { status: number; body: unknown };

const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** `GET /api/status`: the bot's status plus the launcher's update state. */
export function apiStatus(deps: AdminDeps): ApiReply {
  const s = deps.bot.status();
  const row = deps.bot.services.db.prepare("SELECT MAX(sent_at) AS at FROM outbox WHERE state = 'sent'").get() as { at: string | null };
  const backup = backupFiles(deps.dataDir)[0];
  return {
    status: 200,
    body: {
      ...s,
      adminVersion: deps.version,
      lastSendAt: row.at,
      lastBackupAt: backup ? backup.at.toISOString() : null,
      launcher: { connected: deps.bot.services.launcher.connected, update: deps.bot.services.launcher.lastStatus() ?? null },
    },
  };
}

let checking: Promise<CheckResult[]> | undefined;

/** `GET /api/check`: the read-only channel contract against the live channel. Never sends; one run at a time. */
export async function apiCheck(deps: AdminDeps): Promise<ApiReply> {
  try {
    checking ??= channelContractChecks(deps.channel, { canSend: false }).finally(() => {
      checking = undefined;
    });
    return { status: 200, body: { results: await checking } };
  } catch (err) {
    return { status: 500, body: { error: msgOf(err) } };
  }
}

export function apiLauncher(deps: AdminDeps, what: "update" | "rollback"): ApiReply {
  const link = deps.bot.services.launcher;
  const ok = what === "update" ? link.requestUpdate() : link.requestRollback();
  return ok ? { status: 202, body: { ok: true } } : { status: 503, body: { ok: false, error: "no launcher" } };
}
