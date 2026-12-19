import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { foldVi, sessionTryLimitFile, SignInLimit, signInLimitFile, systemClock } from "@linglot/core";
import { createQrHolder } from "@linglot/admin";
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

/** Lines of piped stdin, read once, for `admin set-password` on a server (`... | node bot.mjs admin set-password`). */
let piped: Promise<string[]> | undefined;
async function askHidden(question: string): Promise<string> {
  if (!process.stdin.isTTY) {
    piped ??= (async () => {
      const chunks: Buffer[] = [];
      for await (const c of process.stdin) chunks.push(c as Buffer);
      return Buffer.concat(chunks).toString("utf8").split(/\r?\n/);
    })();
    return (await piped).shift() ?? "";
  }
  // At a terminal: the prompt shows, the typed characters do not.
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const out = rl as unknown as { _writeToOutput: (s: string) => void };
  let prompted = false;
  out._writeToOutput = (s: string): void => {
    if (!prompted) {
      process.stdout.write(s);
      prompted = true;
    }
  };
  try {
    return await rl.question(question);
  } finally {
    rl.close();
    process.stdout.write("\n");
  }
}

const qr = createQrHolder(systemClock);

const env: CliEnv = {
  qr,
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
      onQr: (png) => qr.set(png),
      clock,
      log,
      host: machine.host,
      allowProductionInDev,
      // Shared with the admin page's "Đăng nhập lại": every fresh QR sign-in counts, across restarts.
      signInLimit: new SignInLimit({ file: signInLimitFile(machine.dataDir), clock }),
      sessionTryLimit: new SignInLimit({ file: sessionTryLimitFile(machine.dataDir), clock, perHour: Infinity }),
      ...(machine.productionAccountId !== undefined ? { productionAccountId: machine.productionAccountId } : {}),
    }),
  adminClient: (machine) => httpAdminClient({ port: machine.adminPort, tokenFile: join(machine.dataDir, "config", "admin-token"), fetchImpl: fetch }),
  confirm: async (q) => ["co", "yes", "y"].includes(foldVi(await ask(q)).trim()),
  askSecret: (q) => ask(q),
  askHidden,
  waitForShutdown: () =>
    new Promise<void>((resolve) => {
      process.once("SIGINT", () => resolve());
      process.once("SIGTERM", () => resolve());
      // Started by the launcher: if it goes away, stop cleanly rather than run unsupervised.
      if (typeof process.send === "function") process.once("disconnect", () => resolve());
    }),
};

process.exit(await runCli(process.argv.slice(2), env));
