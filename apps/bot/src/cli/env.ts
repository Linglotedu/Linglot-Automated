import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { AiClient, Channel, ClosableLogger, Clock, MachineConfig, PackDef } from "@linglot/core";
import type { QrHolder } from "@linglot/admin";
import type { Host } from "@linglot/host";
import type { AdminClient } from "./admin-client.js";

/** Everything a command touches outside its own logic. `main.ts` builds the real one; tests pass fakes. */
export type CliEnv = {
  out: (line: string) => void;
  err: (line: string) => void;
  /** Install root (`C:\Linglot`) or the repository in development. */
  root: string;
  /** Default data folder when `--data` is not given. */
  dataDir: string;
  assetsRoot: string;
  version: string;
  clock: Clock;
  fetchImpl: typeof fetch;
  pack: PackDef<unknown>;
  createHost(machine: MachineConfig): Host;
  /** The real Zalo channel. Only `start` (without --fake-channel) and `check --allow-signin` call it. */
  createChannel(o: { machine: MachineConfig; log: ClosableLogger; clock: Clock; allowProductionInDev: boolean }): Channel;
  /** The channel is only the bot's line to another program that holds the Zalo connection (`zalo-bridge`). */
  bridged?: boolean;
  adminClient(machine: MachineConfig): AdminClient;
  /** Asks a yes/no question on the terminal. False when nobody can answer. */
  confirm(questionVi: string): Promise<boolean>;
  /** Reads a passphrase from the terminal. */
  askSecret(questionVi: string): Promise<string>;
  /**
   * Reads a password without showing it: typed at a terminal (no echo), or one line of piped stdin (so a server can
   * script it). Never from the command line itself. Default: `askSecret`.
   */
  askHidden?(questionVi: string): Promise<string>;
  /** Resolves when the bot should stop (Ctrl+C, the container stopping). */
  waitForShutdown(): Promise<void>;
  /** Default: the AI gateway. Tests pass a fake. */
  ai?: AiClient;
  /** Holds the newest sign-in QR for the admin page; the Zalo channel's onQr writes to it. */
  qr?: QrHolder;
  /** Admin page port: default the machine's adminPort; `false` leaves the page off (tests). */
  adminPort?: number | false;
};

export type Paths = { root: string; dataDir: string; assetsRoot: string; version: string };

/**
 * Where things are. A bundle runs as `<root>\versions\<v>\bot.mjs` with `assets\` beside it; in development the
 * repository is the root, data lives in `.data\` and the core package holds the migrations. `LINGLOT_ROOT`,
 * `LINGLOT_DATA` and `LINGLOT_ASSETS` override each (so another machine or a server can lay things out differently).
 */
export function resolvePaths(o: { scriptDir: string; cwd: string; env: Record<string, string | undefined> }): Paths {
  const bundled = basename(dirname(o.scriptDir)) === "versions";
  const root = o.env.LINGLOT_ROOT ?? (bundled ? resolve(o.scriptDir, "..", "..") : o.cwd);
  const dataDir = o.env.LINGLOT_DATA ?? join(root, bundled ? "data" : ".data");
  const bundleAssets = join(o.scriptDir, "assets");
  const assetsRoot = o.env.LINGLOT_ASSETS ?? (existsSync(bundleAssets) ? bundleAssets : devCoreFolder());
  let version = "0.0.0-dev";
  const manifest = join(o.scriptDir, "manifest.json");
  if (existsSync(manifest)) {
    try {
      version = (JSON.parse(readFileSync(manifest, "utf8")) as { version?: string }).version ?? version;
    } catch {
      // a broken manifest leaves the dev version
    }
  }
  return { root, dataDir, assetsRoot, version };
}

/** packages/core in the repository (its `migrations/` and `templates/`). */
export function devCoreFolder(): string {
  return dirname(dirname(fileURLToPath(import.meta.resolve("@linglot/core"))));
}
