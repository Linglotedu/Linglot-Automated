import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { foldVi, systemClock } from "@linglot/core";
import { createQrHolder } from "@linglot/admin";
import { bridgeSocket, RemoteZaloChannel, ZaloChannel } from "@linglot/channel-zalo";
import { createHost } from "@linglot/host";
import { pack } from "@linglot/pack-linglot";
import { httpAdminClient } from "./cli/admin-client.js";
import type { CliEnv } from "./cli/env.js";
import { resolvePaths } from "./cli/env.js";
import { runCli } from "./cli/run.js";
import { zaloOptions } from "./zalo.js";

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
  // At a terminal: the prompt shows, the typed characters go nowhere.
  process.stdout.write(question);
  const nowhere = new Writable({ write: (_chunk, _encoding, done) => done() });
  const rl = createInterface({ input: process.stdin, output: nowhere, terminal: true });
  try {
    return await rl.question("");
  } finally {
    rl.close();
    process.stdout.write("\n");
  }
}

const qr = createQrHolder(systemClock);
const onQr = (png: Buffer): void => qr.set(png);
/** On the server `linglot-zalo` holds the connection (docs/server.md). */
const bridged = process.env.LINGLOT_ZALO_BRIDGE === "1";

const env: CliEnv = {
  qr,
  out: (l) => console.log(l),
  err: (l) => console.error(l),
  ...paths,
  clock: systemClock,
  fetchImpl: fetch,
  pack,
  createHost: (machine) => createHost(machine),
  bridged,
  createChannel: ({ machine, log, clock, allowProductionInDev }) =>
    bridged
      ? new RemoteZaloChannel({ socketPath: bridgeSocket(machine.dataDir), clock, log, onQr })
      : new ZaloChannel({
        ...zaloOptions(machine.dataDir, clock), onQr, log, host: machine.host, allowProductionInDev,
        ...(machine.productionAccountId !== undefined ? { productionAccountId: machine.productionAccountId } : {}),
      }),
  adminClient: (machine) => httpAdminClient({ port: machine.adminPort, tokenFile: join(machine.dataDir, "config", "admin-token"), fetchImpl: fetch }),
  confirm: async (q) => ["co", "yes", "y"].includes(foldVi(await ask(q)).trim()),
  askSecret: (q) => (process.stdin.isTTY ? askHidden(q) : Promise.resolve("")),
  askHidden,
  waitForShutdown: () =>
    new Promise<void>((resolve) => {
      process.once("SIGINT", () => resolve());
      process.once("SIGTERM", () => resolve());
    }),
};

process.exit(await runCli(process.argv.slice(2), env));
