import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { foldVi, systemClock } from "@linglot/core";
import { ZaloChannel } from "@linglot/channel-zalo";
import { createHost } from "@linglot/host";
import { pack } from "@linglot/pack-linglot";
import { httpAdminClient } from "./cli/admin-client.js";
import type { CliEnv } from "./cli/env.js";
import { resolvePaths } from "./cli/env.js";
import { runCli } from "./cli/run.js";

/** The entry point (`node bot.mjs <command>`): builds the real environment and runs the command line. */
const paths = resolvePaths({ scriptDir: dirname(fileURLToPath(import.meta.url)), cwd: process.cwd(), env: process.env });

async function ask(question: string): Promise<string> {
  if (!process.stdin.isTTY) return "";
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}

const env: CliEnv = {
  out: (l) => console.log(l),
  err: (l) => console.error(l),
  ...paths,
  clock: systemClock,
  fetchImpl: fetch,
  pack,
  createHost: (machine) => createHost(machine, paths.root),
  createChannel: ({ machine, log, clock, allowProductionInDev }) =>
    new ZaloChannel({
      sessionFile: join(machine.dataDir, "zalo", "session.json"),
      selfNames: ["Linglot"],
      onQr: (png) => {
        // The admin page (Task 24) shows this file while a sign-in is needed.
        mkdirSync(join(machine.dataDir, "zalo"), { recursive: true });
        writeFileSync(join(machine.dataDir, "zalo", "qr.png"), png);
      },
      clock,
      log,
      host: machine.host,
      allowProductionInDev,
      ...(machine.productionAccountId !== undefined ? { productionAccountId: machine.productionAccountId } : {}),
    }),
  adminClient: (machine) => httpAdminClient({ port: machine.adminPort, tokenFile: join(machine.dataDir, "config", "admin-token"), fetchImpl: fetch }),
  confirm: async (q) => ["co", "yes", "y"].includes(foldVi(await ask(q)).trim()),
  askSecret: (q) => ask(q),
  waitForShutdown: () =>
    new Promise<void>((resolve) => {
      process.once("SIGINT", () => resolve());
      process.once("SIGTERM", () => resolve());
      // Started by the launcher: if it goes away, stop cleanly rather than run unsupervised.
      if (typeof process.send === "function") process.once("disconnect", () => resolve());
    }),
};

process.exit(await runCli(process.argv.slice(2), env));
