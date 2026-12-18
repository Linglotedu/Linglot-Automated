import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";
import { FakeClock, runChannelContract } from "@linglot/testkit";
import { fixture } from "./fixtures.js";
import { StubZca } from "./stub-zca.js";
import { ZaloChannel } from "./zalo-channel.js";

const dir = mkdtempSync(join(tmpdir(), "dữ liệu hợp đồng "));
let channel: ZaloChannel | undefined;
afterAll(() => {
  channel?.stop();
  rmSync(dir, { recursive: true, force: true });
});

// The stub stands in for zca-js: nothing here signs in to Zalo or sends anything.
runChannelContract("ZaloChannel on a stub zca-js", () => {
  const stub = new StubZca();
  const sessionFile = join(dir, "zalo-session.json");
  writeFileSync(sessionFile, JSON.stringify({ imei: "i", userAgent: "u", cookie: [] }));
  const nothing = (): void => {};
  channel = new ZaloChannel({
    sessionFile,
    selfNames: ["Linglot Bot"],
    onQr: nothing,
    clock: new FakeClock(new Date("2026-12-18T03:00:00Z")),
    log: { info: nothing, warn: nothing, error: nothing },
    zcaFactory: stub.factory,
    host: "dev",
    echoWaitMs: 50,
    isZaloReachable: () => Promise.resolve(false), // never contact Zalo from a test
  });
  return Promise.resolve({
    channel,
    canSend: true,
    testThreadId: "5500200",
    deliver: () => stub.emit("message", fixture("group-text-mention-quote")),
  });
});
