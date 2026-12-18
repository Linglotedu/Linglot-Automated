import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readSecret, readTelegramSecrets, telegramNotifier } from "./telegram.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "Linglot Test dữ liệu "));
  mkdirSync(join(dir, "config"), { recursive: true });
  writeFileSync(join(dir, "config", "secrets.enc"), JSON.stringify({ TELEGRAM_BOT_TOKEN: { blob: "AAAA", setAt: "x" }, TELEGRAM_CHAT_ID: { blob: "BBBB", setAt: "x" } }));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const scripts: string[] = [];
const run = (script: string): Promise<string> => {
  scripts.push(script);
  return Promise.resolve(Buffer.from(script.includes("'AAAA'") ? "123:SECRET" : "-42").toString("base64"));
};

describe("telegram", () => {
  it("decrypts the token and chat id through PowerShell scripts that hold the blobs, not the plain values", async () => {
    expect(await readTelegramSecrets(dir, run)).toEqual({ token: "123:SECRET", chatId: "-42" });
    expect(scripts.join("")).toContain("ProtectedData]::Unprotect");
  });

  it("reads one named secret (the GitHub read token), and undefined when it or the file is missing", async () => {
    expect(await readSecret(dir, "TELEGRAM_BOT_TOKEN", run)).toBe("123:SECRET");
    expect(await readSecret(dir, "GITHUB_READ_TOKEN", run)).toBeUndefined();
    expect(await readSecret(join(dir, "nowhere"), "GITHUB_READ_TOKEN", run)).toBeUndefined();
  });

  it("posts to the Bot API with a timeout signal", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const logs: string[] = [];
    await telegramNotifier({ dataDir: dir, run, log: (l) => logs.push(l), fetchImpl: ((url: string, init: RequestInit) => (calls.push({ url, init }), Promise.resolve({ ok: true, status: 200 }))) as unknown as typeof fetch })("xin chào");
    expect(calls[0]!.url).toBe("https://api.telegram.org/bot123:SECRET/sendMessage");
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ chat_id: "-42", text: "xin chào" });
    expect(calls[0]!.init.signal).toBeInstanceOf(AbortSignal);
  });

  it("only logs on failure, and never the token", async () => {
    const logs: string[] = [];
    await telegramNotifier({ dataDir: dir, run, log: (l) => logs.push(l), fetchImpl: ((url: string) => Promise.reject(new Error(`failed ${url}`))) as unknown as typeof fetch })("x");
    expect(logs).toHaveLength(1);
    expect(logs.join("")).not.toContain("SECRET");
  });

  it("logs and sends nothing when there is no secrets file", async () => {
    rmSync(join(dir, "config"), { recursive: true });
    const logs: string[] = [];
    await telegramNotifier({ dataDir: dir, run, log: (l) => logs.push(l) })("x");
    expect(logs).toHaveLength(1);
  });
});
