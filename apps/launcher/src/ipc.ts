import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** What the bot may ask the launcher. */
export type BotMessage = { type: "update-request" } | { type: "rollback-request" } | { type: "status-request" };

/** The launcher's update state as the bot and the admin page see it (Task 26 fills it in). */
export type UpdateStatus = { state: string; messageVi: string; at: string; from?: string; to?: string; notesVi?: string[] };

export type LauncherMessage = { type: "update-status"; status: UpdateStatus } | { type: "stop" };

export function parseBotMessage(m: unknown): BotMessage | undefined {
  const t = typeof m === "object" && m !== null ? (m as { type?: unknown }).type : undefined;
  return t === "update-request" || t === "rollback-request" || t === "status-request" ? { type: t } : undefined;
}

/** Answers a bot request. Task 26 replaces this with the real updater; until then nothing can be updated. */
export type RequestHandler = (m: BotMessage) => UpdateStatus | Promise<UpdateStatus>;

export const idleHandler = (now: () => Date): RequestHandler => () => ({
  state: "idle",
  messageVi: "Chưa có cập nhật (bộ cập nhật được thêm ở bước sau)",
  at: now().toISOString(),
});

/** Writes `data/update-status.json` through a temporary file and a rename. */
export function writeUpdateStatus(dataDir: string, status: UpdateStatus): void {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, "update-status.json");
  writeFileSync(`${file}.tmp`, `${JSON.stringify(status, null, 2)}\n`, "utf8");
  renameSync(`${file}.tmp`, file);
}
