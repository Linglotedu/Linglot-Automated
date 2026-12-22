import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { aiMigrations, registerAiSettings } from "@linglot/ai";
import { existsSync } from "node:fs";
import { createLogger, type AiClient, type Clock, type ClosableLogger, type LoadPackOptions, type MoveHost, type PlatformLog } from "@linglot/core";
import { NotSupportedError, type Host } from "@linglot/host";
import type { CliEnv } from "./env.js";

export type Flags = {
  data?: string;
  "dry-run"?: boolean;
  "fake-channel"?: boolean;
  "i-stopped-production"?: boolean;
  media?: boolean;
  "for-move"?: boolean;
  "allow-signin"?: boolean;
  force?: boolean;
  pilot?: boolean;
  class?: string;
  folder?: string;
  file?: string;
  live?: boolean;
  "print-prompt"?: boolean;
};

export type CommandArgs = { flags: Flags; positionals: string[]; dataDir: string };
export type Command = (env: CliEnv, a: CommandArgs) => Promise<number>;

/** A logger that writes nothing (offline commands print to the terminal instead). */
const quietLog: PlatformLog = { info: () => {}, warn: () => {}, error: () => {} };

/** Offline commands never call an AI: a feature that tries gets a clear error. */
const noAi: AiClient = {
  extract: () => Promise.reject(new Error("AI is not available in offline commands")),
  converse: () => Promise.reject(new Error("AI is not available in offline commands")),
  write: () => Promise.reject(new Error("AI is not available in offline commands")),
  classify: () => Promise.reject(new Error("AI is not available in offline commands")),
  spend: () => ({ monthUsd: 0, capUsd: 0, byFeature: {}, dayUsd: 0 }),
};

/** The pack-loading options shared by self-test, doctor and migrate. */
export function loadOptions(env: CliEnv): LoadPackOptions {
  const aiAssets = existsSync(join(env.assetsRoot, "migrations", "ai")) ? { assetsRoot: env.assetsRoot } : {};
  return {
    pack: env.pack, clock: env.clock, log: quietLog, ai: env.ai ?? noAi, assetsRoot: env.assetsRoot,
    extraMigrations: aiMigrations(aiAssets), registerSettings: registerAiSettings,
  };
}

/** The file logger of `data/logs`. */
export function fileLog(dataDir: string, clock: Clock): ClosableLogger {
  mkdirSync(join(dataDir, "logs"), { recursive: true });
  return createLogger({ dir: join(dataDir, "logs"), clock });
}

/** `20261218-023000` in UTC, for file names. */
export const stamp = (clock: Clock): string => clock.now().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);

/** What backup and restore need from the host. Service control is skipped where the host has none (development). */
export function moveHost(host: Host): MoveHost {
  const optional = async (fn: () => Promise<void>): Promise<void> => {
    try {
      await fn();
    } catch (err) {
      if (!(err instanceof NotSupportedError)) throw err;
    }
  };
  return {
    async secretsExport() {
      const out: Record<string, string> = {};
      for (const name of await host.secrets.list()) {
        const v = await host.secrets.get(name);
        if (v !== undefined) out[name] = v;
      }
      return out;
    },
    async secretsImport(values) {
      for (const [k, v] of Object.entries(values)) await host.secrets.set(k, v);
    },
    stopService: () => optional(() => host.service.stop()),
    disableService: () => optional(() => host.service.disable()),
  };
}
