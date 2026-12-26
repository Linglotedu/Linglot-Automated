import { join } from "node:path";
import { sessionTryLimitFile, SignInLimit, signInLimitFile, type Clock } from "@linglot/core";
import type { ZaloChannelOptions } from "@linglot/channel-zalo";

/** What the Zalo channel needs from the data folder, the same for the bot that holds its connection itself and for `zalo-bridge`. */
export const zaloOptions = (dataDir: string, clock: Clock): Pick<ZaloChannelOptions, "sessionFile" | "selfNames" | "clock" | "signInLimit" | "sessionTryLimit"> => ({
  sessionFile: join(dataDir, "zalo", "session.json"),
  selfNames: ["Linglot"],
  clock,
  // Shared with the admin page's "Đăng nhập lại": every fresh QR sign-in counts, across restarts.
  signInLimit: new SignInLimit({ file: signInLimitFile(dataDir), clock }),
  sessionTryLimit: new SignInLimit({ file: sessionTryLimitFile(dataDir), clock, perHour: Infinity }),
});
