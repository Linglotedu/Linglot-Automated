import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dailyLog } from "./log.js";
import { Supervisor } from "./supervisor.js";
import { telegramNotifier } from "./telegram.js";

/**
 * The launcher process (`bin/launcher/<version>/launcher.mjs`, started by the boot shim): it keeps the bot running.
 * Layout: `<root>/bin/launcher/<version>/launcher.mjs`, `<root>/current.txt`, `<root>/versions/<v>/bot.mjs`, `<root>/data`.
 */
const root = process.env.LINGLOT_ROOT ?? resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const dataDir = process.env.LINGLOT_DATA ?? join(root, "data");
const log = dailyLog(dataDir);
const supervisor = new Supervisor({ root, dataDir, nodeExe: process.execPath, log, notify: telegramNotifier({ dataDir, log }) });

let stopping = false;
const shutdown = (): void => {
  if (stopping) return;
  stopping = true;
  log("launcher stopping");
  void supervisor.stop().then(() => process.exit(0));
};
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
log(`launcher started (root ${root})`);
supervisor.start();
