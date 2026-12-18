import { mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { writeFileSynced } from "./pointer.js";

/** A stored setting override and the default it masks (absent when the bot does not know the scope or path). */
export type OverrideDefault = { scope: string; path: string; classId: string; default?: unknown };

/** What the bot may ask or tell the launcher. */
/** A rollback request may name the version it leaves and the one it goes to (as the page showed them). */
export type BotRequest = { type: "update-request" } | { type: "rollback-request"; from?: string; to?: string } | { type: "status-request" };
export type BotMessage = BotRequest | { type: "job-error"; job: string; at: string } | { type: "overrides"; items: OverrideDefault[] };

export type UpdateState = "idle" | "checking" | "downloading" | "verifying" | "testing" | "switching" | "watching" | "done" | "rolled_back" | "failed";

/** The launcher's update state as the bot and the admin page see it, also in `data/update-status.json`. */
export type UpdateStatus = {
  state: UpdateState;
  messageVi: string;
  /** The same in English (a status file from an older launcher has none). */
  messageEn?: string;
  at: string;
  from?: string;
  to?: string;
  /** One entry per release between the running version and the new one (oldest first), plus overridden defaults that change. */
  notesVi?: string[];
  /** The last update that went through, for the 24-hour watch after it (M18). */
  lastUpdate?: { at: string; version: string; build: number; from: string };
  /** Where "Quay lại bản trước" would go now: the newest good installed version older than the running one ("" for none). */
  rollbackTo?: string;
};

export type LauncherMessage = { type: "update-status"; status: UpdateStatus } | { type: "stop" } | { type: "overrides-request" } | { type: "alerts-pending" };

const isObj = (m: unknown): m is Record<string, unknown> => typeof m === "object" && m !== null;

export function parseBotMessage(m: unknown): BotMessage | undefined {
  if (!isObj(m)) return undefined;
  const t = m.type;
  if (t === "rollback-request") return { type: t, ...(typeof m.from === "string" ? { from: m.from } : {}), ...(typeof m.to === "string" ? { to: m.to } : {}) };
  if (t === "update-request" || t === "status-request") return { type: t };
  if (t === "job-error" && typeof m.job === "string" && typeof m.at === "string") return { type: t, job: m.job, at: m.at };
  if (t === "overrides" && Array.isArray(m.items)) {
    const items = m.items.filter((i): i is OverrideDefault => isObj(i) && typeof i.scope === "string" && typeof i.path === "string" && typeof i.classId === "string");
    return { type: t, items };
  }
  return undefined;
}

/** Answers an update, rollback or status request from the bot (the updater; the idle answer when there is none). */
export type RequestHandler = (m: BotRequest) => UpdateStatus | Promise<UpdateStatus>;

export const idleHandler = (now: () => Date): RequestHandler => () => ({
  state: "idle",
  messageVi: "Chưa có thông tin cập nhật",
  messageEn: "No update information yet",
  at: now().toISOString(),
});

/** Writes `data/update-status.json` through a flushed temporary file and a rename (a restarted launcher reads it to resume a watch). */
export function writeUpdateStatus(dataDir: string, status: UpdateStatus): void {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, "update-status.json");
  writeFileSynced(`${file}.tmp`, `${JSON.stringify(status, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}
