import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AutoUpdater } from "./auto-update.js";
import { githubReleaseSource } from "./github.js";
import type { UpdateStatus } from "./ipc.js";
import { dailyLog } from "./log.js";
import { readReleaseRepo } from "./machine.js";
import { readHealth, RemoteCheck } from "./remote-check.js";
import { Supervisor } from "./supervisor.js";
import { readSecret, telegramNotifier } from "./telegram.js";
import { Updater } from "./updater.js";

/**
 * The launcher process (`bin/launcher/<version>/launcher.mjs`, started by the boot shim): it keeps the bot running
 * and updates it. Layout: `<root>/bin/launcher/<version>/launcher.mjs`, `<root>/current.txt`,
 * `<root>/versions/<v>/bot.mjs`, `<root>/data`.
 */
const here = dirname(fileURLToPath(import.meta.url));
const root = process.env.LINGLOT_ROOT ?? resolve(here, "..", "..", "..");
const dataDir = process.env.LINGLOT_DATA ?? join(root, "data");
/** The launcher's version is the name of its folder under bin/launcher. */
const launcherVersion = basename(here);
const log = dailyLog(dataDir);
const notify = telegramNotifier({ dataDir, log });
const supervisor: Supervisor = new Supervisor({
  root, dataDir, nodeExe: process.execPath, log, notify,
  onRequest: (m): UpdateStatus => updater.handle(m),
  onJobError: (job, at): void => updater.onJobError(job, at),
  onCrashLoop: (): boolean => updater.onCrashLoop(),
});
const updater: Updater = new Updater({
  root, dataDir, nodeExe: process.execPath, launcherVersion, supervisor, log,
  ...githubReleaseSource({ repo: readReleaseRepo(dataDir), getToken: () => readSecret(dataDir, "GITHUB_READ_TOKEN") }),
  exit: (code) => process.exit(code),
  beforeRestart: (s) => autoUpdater.onLauncherRestart(s),
});
// The daily automatic update (setting `updates.autoAt`, default 03:00 Vietnam time; paused with `updates.auto`).
const autoUpdater: AutoUpdater = new AutoUpdater({ dataDir, updater, notify, log });
// The outside ping (healthchecks.io), only when HEALTHCHECK_URL is set: it stops when the bot, the service or the PC does.
const remoteCheck = new RemoteCheck({ getUrl: () => readSecret(dataDir, "HEALTHCHECK_URL"), health: () => readHealth(dataDir), log });

// A stray error must not take the supervisor down: log what it was (never the stack, which can hold paths and values) and carry on.
process.on("uncaughtException", (err) => log(`uncaught exception: ${err.name}: ${err.message}`));
process.on("unhandledRejection", (reason) => log(`unhandled rejection: ${reason instanceof Error ? `${reason.name}: ${reason.message}` : typeof reason}`));

let stopping = false;
const shutdown = (): void => {
  if (stopping) return;
  stopping = true;
  log("launcher stopping");
  autoUpdater.stop();
  remoteCheck.stop();
  void supervisor.stop().then(() => process.exit(0));
};
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
log(`launcher ${launcherVersion} started (root ${root})`);
supervisor.start();
// Finish what the last launcher left: an update waiting for this launcher (exit 75), or a switch it was watching.
void updater.resume();
autoUpdater.start();
remoteCheck.start();
