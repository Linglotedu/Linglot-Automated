import { join } from "node:path";
import type { MachineConfig } from "@linglot/core";
import type { RunCommand } from "./command.js";

/** Secret names the platform knows about (Task 20 amendment M13). */
export const KNOWN_SECRET_NAMES = [
  "AI_GEMINI_KEY",
  "AI_GROQ_KEY",
  "AI_OPENROUTER_KEY",
  "AI_DEEPSEEK_KEY",
  "AI_CLAUDE_KEY",
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_CHAT_ID",
  "SMTP_URL",
  "GOOGLE_SA_JSON",
  "GITHUB_READ_TOKEN",
  "BACKUP_PASSPHRASE",
  "HEALTHCHECK_URL",
  "STAFF_RELAY_KEY",
] as const;
export type SecretName = (typeof KNOWN_SECRET_NAMES)[number];

export type SecretMeta = { setAt: string; expiresAt?: string; unreadable?: true };

/** A stored secret that cannot be decrypted (moved machine, damaged file). `get` returns undefined; this is what gets logged. */
export class SecretUnreadableError extends Error {
  readonly messageVi: string;
  constructor(readonly secretName: string, cause?: unknown) {
    super(`Secret ${secretName} is unreadable`, { cause });
    this.name = "SecretUnreadableError";
    this.messageVi = `Không đọc được khoá ${secretName} (có thể đã chuyển máy hoặc tệp hỏng). Hãy nhập lại ở Bảng điều khiển, mục Cài đặt.`;
  }
}

export interface SecretStore {
  get(name: string): Promise<string | undefined>;
  set(name: string, value: string, opts?: { expiresAt?: string }): Promise<void>;
  list(): Promise<string[]>;
  meta(name: string): Promise<SecretMeta | undefined>;
}

export type ServiceInstall = { name: "LinglotAssistant"; display: "Linglot Assistant"; exe: string; args: string[] };

export interface ServiceControl {
  install(o: ServiceInstall): Promise<void>;
  uninstall(): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
  status(): Promise<"running" | "stopped" | "stopping" | "missing" | "unknown">;
  disable(): Promise<void>;
}

export type HostCheck = { id: string; ok: boolean; messageVi: string; fixVi?: string };

export interface Host {
  kind: MachineConfig["host"];
  paths: { root: string; data: string; bin: string; versions: string; currentFile: string };
  secrets: SecretStore;
  service: ServiceControl;
  checks(): Promise<HostCheck[]>;
}

/** Thrown by service operations the host cannot perform (dev machine, Docker). */
export class NotSupportedError extends Error {
  constructor(what: string) {
    super(`Not supported on this host: ${what}`);
    this.name = "NotSupportedError";
  }
}

/** Test seams; production code passes nothing. */
export type HostDeps = {
  run?: RunCommand;
  warn?: (message: string) => void;
  statfs?: (path: string) => Promise<{ bavail: number; bsize: number }>;
  nowIso?: () => string;
  /** The environment (`LINGLOT_SECRETS_KEY` on Linux); default `process.env`. */
  env?: Record<string, string | undefined>;
};

export function hostPaths(cfg: MachineConfig, root: string): Host["paths"] {
  return { root, data: cfg.dataDir, bin: join(root, "bin"), versions: join(root, "versions"), currentFile: join(root, "current.txt") };
}

