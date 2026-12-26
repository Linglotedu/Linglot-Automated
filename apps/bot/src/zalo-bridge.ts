import { join } from "node:path";
import { createLogger, isMoved, systemClock } from "@linglot/core";
import { bridgeSocket, ZaloBridge, ZaloChannel } from "@linglot/channel-zalo";
import { zaloOptions } from "./zalo.js";

/**
 * The entry point of the container `linglot-zalo` (docs/server.md): holds the Zalo connection while the bot is updated. It knows no
 * database, no AI and no class, so it is replaced only when something of its own changes. Only for the server.
 */
const dataDir = process.env.LINGLOT_DATA;
if (process.env.LINGLOT_HOST !== "linux-docker" || !dataDir) {
  console.error("This program runs only in its container on the server.");
  process.exit(1);
}
const log = createLogger({ dir: join(dataDir, "logs"), program: "zalo" });
const bridge = new ZaloBridge({
  socketPath: bridgeSocket(dataDir),
  clock: systemClock,
  log,
  channel: (onQr) => new ZaloChannel({ ...zaloOptions(dataDir, systemClock), onQr, log, host: "linux-docker" }),
  moved: () => isMoved(dataDir),
  onStuck: () => void setTimeout(() => process.exit(1), 1_000), // the bot hears why first; Docker starts a fresh one
});
try {
  await bridge.listen();
} catch (err) {
  log.error({ err }, "the Zalo program does not start");
  console.error(err instanceof Error ? err.message : err);
  await log.close();
  process.exit(1);
}
log.info({}, "the Zalo program is ready; it signs in when the bot asks for its line");
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void bridge.close().then(() => log.close()).finally(() => process.exit(0)));
}
