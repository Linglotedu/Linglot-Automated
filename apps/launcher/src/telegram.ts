import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { LogFn } from "./log.js";

/** Runs PowerShell with the script on stdin (values never on the command line) and returns its output. */
export type RunPowerShell = (script: string) => Promise<string>;

const PS_ARGS = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "-"];
const PREAMBLE = "$ErrorActionPreference = 'Stop'\nAdd-Type -AssemblyName System.Security\n$scope = [System.Security.Cryptography.DataProtectionScope]::LocalMachine\n";

export const runPowerShell: RunPowerShell = (script) =>
  new Promise((resolve, reject) => {
    const child = spawn("powershell", PS_ARGS, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill(), 30_000);
    child.stdout.on("data", (d: Buffer) => (out += d.toString("utf8")));
    child.stderr.on("data", (d: Buffer) => (err += d.toString("utf8")));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0 && out.trim() !== "") resolve(out.trim());
      else if (code === 0) reject(new Error("PowerShell gave no answer"));
      else reject(new Error(`PowerShell exited with code ${code}`));
    });
    // `-Command -` waits for a blank line before a multi-line statement runs: always end with one (as packages/host psInput).
    child.stdin.end(`${script.replace(/\n*$/, "")}\n\n`);
  });

/** Decrypts one LocalMachine-DPAPI blob (base64) the way packages/host does. */
export async function dpapiDecode(blob: string, run: RunPowerShell = runPowerShell): Promise<string> {
  if (!/^[A-Za-z0-9+/=]+$/.test(blob)) throw new Error("Corrupt secret blob");
  const out = await run(`${PREAMBLE}$blob = [Convert]::FromBase64String('${blob}')\n$p = [System.Security.Cryptography.ProtectedData]::Unprotect($blob, $null, $scope)\n[Console]::Out.Write([Convert]::ToBase64String($p))\n`);
  return Buffer.from(out, "base64").toString("utf8");
}

const readBlobs = (dataDir: string): Record<string, { blob?: unknown } | undefined> =>
  JSON.parse(readFileSync(join(dataDir, "config", "secrets.enc"), "utf8")) as Record<string, { blob?: unknown } | undefined>;

/** Reads TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID from `data/config/secrets.enc` (`{ NAME: { blob, ... } }`). */
export async function readTelegramSecrets(dataDir: string, run: RunPowerShell = runPowerShell): Promise<{ token: string; chatId: string } | undefined> {
  const all = readBlobs(dataDir);
  const tokenBlob = all.TELEGRAM_BOT_TOKEN?.blob;
  const chatBlob = all.TELEGRAM_CHAT_ID?.blob;
  if (typeof tokenBlob !== "string" || typeof chatBlob !== "string") return undefined;
  return { token: (await dpapiDecode(tokenBlob, run)).trim(), chatId: (await dpapiDecode(chatBlob, run)).trim() };
}

/** One secret from `data/config/secrets.enc`, or undefined when the file or the name is missing. */
export async function readSecret(dataDir: string, name: string, run: RunPowerShell = runPowerShell): Promise<string | undefined> {
  let all;
  try {
    all = readBlobs(dataDir);
  } catch {
    return undefined;
  }
  const blob = all[name]?.blob;
  return typeof blob === "string" ? (await dpapiDecode(blob, run)).trim() || undefined : undefined;
}

/** Sends a line; resolves false when it could not be sent (true or nothing: sent). Never throws. */
export type Notify = (text: string) => Promise<boolean | void>;

/** Sends a Telegram message straight to the Bot API (the bot is down, so nothing else can). Any failure is only logged, never the token. */
export function telegramNotifier(o: { dataDir: string; log: LogFn; run?: RunPowerShell; fetchImpl?: typeof fetch }): Notify {
  const doFetch = o.fetchImpl ?? fetch;
  return async (text) => {
    try {
      const s = await readTelegramSecrets(o.dataDir, o.run);
      if (!s) {
        o.log("telegram: no token or chat id stored; alert not sent");
        return false;
      }
      const res = await doFetch(`https://api.telegram.org/bot${s.token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: s.chatId, text }),
        signal: AbortSignal.timeout(10_000),
      });
      o.log(res.ok ? "telegram: alert sent" : `telegram: Bot API answered ${res.status}`);
      return res.ok;
    } catch (err) {
      // An error message can carry the request URL (which holds the token), so only its class is logged.
      o.log(`telegram: alert not sent (${err instanceof Error ? err.name : "error"})`);
      return false;
    }
  };
}
