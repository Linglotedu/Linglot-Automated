import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writePointer } from "./pointer.js";
import { Supervisor } from "./supervisor.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "Linglot Test dữ liệu thử nghiệm "));
  const v = join(root, "versions", "1.0.0");
  mkdirSync(v, { recursive: true });
  // A tiny bot: answers a status request, and exits 0 when the launcher says stop.
  writeFileSync(join(v, "bot.mjs"), `process.send({ type: "status-request" });\nprocess.on("message", (m) => { if (m.type === "stop") process.exit(0); if (m.type === "update-status") { process.send({ type: "status-request" }); } });\nsetInterval(() => {}, 1000);\n`);
  writePointer(root, "1.0.0");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("with a real child process", () => {
  it("forks the bot, relays a status request and stops it over IPC without restarting it", async () => {
    const logs: string[] = [];
    const s = new Supervisor({ root, nodeExe: process.execPath, log: (l) => logs.push(l) });
    s.start();
    const status = join(root, "data", "update-status.json");
    const { existsSync } = await import("node:fs");
    for (let i = 0; i < 100 && !existsSync(status); i++) await new Promise((r) => setTimeout(r, 50));
    expect(existsSync(status)).toBe(true);
    await s.stop();
    expect(s.state).toBe("stopped");
    expect(logs.filter((l) => l.startsWith("started")).length).toBe(1);
    expect(logs.some((l) => l.includes("exited with code 0"))).toBe(true);
  });
});
