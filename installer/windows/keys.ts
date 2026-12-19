import { createInterface } from "node:readline/promises";
import type { Readable, Writable } from "node:stream";
import type { SecretName } from "@linglot/host";

/** The keys asked for at install, under the names the bot and launcher read (packages/host KNOWN_SECRET_NAMES). */
export const INSTALL_KEYS: { name: SecretName; labelVi: string; labelEn: string; missingVi: string; missingEn: string }[] = [
  { name: "AI_GEMINI_KEY", labelVi: "Khoá AI Gemini", labelEn: "Gemini AI key", missingVi: "khoá AI Gemini: bot chỉ hiểu lệnh gõ đúng, không hiểu câu tự do", missingEn: "Gemini AI key: the bot understands exact commands only, not free sentences" },
  { name: "TELEGRAM_BOT_TOKEN", labelVi: "Mã bot Telegram (để báo động khi bot ngừng)", labelEn: "Telegram bot token (for alerts when the bot stops)", missingVi: "mã bot Telegram: không ai được báo khi bot ngừng", missingEn: "Telegram bot token: nobody is told when the bot stops" },
  { name: "TELEGRAM_CHAT_ID", labelVi: "Mã cuộc trò chuyện Telegram nhận báo động", labelEn: "Telegram chat ID that receives the alerts", missingVi: "mã cuộc trò chuyện Telegram: không ai được báo khi bot ngừng", missingEn: "Telegram chat ID: nobody is told when the bot stops" },
  {
    name: "HEALTHCHECK_URL", labelVi: "Đường dẫn kiểm tra từ xa (healthchecks.io), không bắt buộc", labelEn: "Remote check URL (healthchecks.io), optional",
    missingVi: "đường dẫn kiểm tra từ xa (không bắt buộc): không ai được báo khi máy tắt hoặc mất mạng", missingEn: "remote check URL (optional): nobody is told when the computer is off or offline",
  },
];

/** Names accepted in a `.env` file for `--import-keys`, and the secret each one is stored as. Everything else is ignored. */
const ENV_NAMES: Record<string, SecretName> = {
  GEMINI_API_KEY: "AI_GEMINI_KEY",
  AI_GEMINI_KEY: "AI_GEMINI_KEY",
  TELEGRAM_BOT_TOKEN: "TELEGRAM_BOT_TOKEN",
  TELEGRAM_CHAT_ID: "TELEGRAM_CHAT_ID",
  HEALTHCHECK_URL: "HEALTHCHECK_URL",
};

/** `KEY=VALUE` lines (optional `export `, quotes, comments, CRLF, BOM) → the known secrets. Unknown names are skipped unread. */
export function parseEnvKeys(text: string): Map<SecretName, string> {
  const out = new Map<SecretName, string>();
  for (const raw of text.replace(/^﻿/, "").split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(raw);
    if (!m) continue;
    const name = ENV_NAMES[m[1] as string];
    if (name === undefined) continue;
    let value = (m[2] as string).trim();
    const q = /^(["'])(.*)\1$/.exec(value);
    if (q) value = q[2] as string;
    if (value !== "") out.set(name, value);
  }
  return out;
}

type TtyIn = Readable & { isTTY?: boolean; setRawMode?: (on: boolean) => unknown };

/**
 * Reads one line without showing it (a console in raw mode; Enter ends it, Backspace deletes, Ctrl+C cancels). When the
 * input is not a console (piped), it reads a plain line, which is not shown either. The value is never echoed.
 */
export function promptHidden(labelVi: string, input: TtyIn, output: Writable): Promise<string> {
  output.write(`${labelVi}: `);
  return new Promise((resolve, reject) => {
    const raw = input.isTTY === true && typeof input.setRawMode === "function";
    let value = "";
    const finish = (err?: Error): void => {
      input.off("data", onData);
      input.off("end", onEnd);
      if (raw) input.setRawMode?.(false);
      input.pause();
      output.write("\n");
      if (err) reject(err);
      else resolve(value.trim());
    };
    const onEnd = (): void => finish();
    const onData = (chunk: Buffer | string): void => {
      const chars = [...chunk.toString()];
      for (const [i, ch] of chars.entries()) {
        if (ch === "\r" || ch === "\n") {
          // Piped input: what follows this line belongs to the next question.
          const rest = chars.slice(i + 1).join("").replace(/^\n/, "");
          finish();
          if (!raw && rest !== "") input.unshift(Buffer.from(rest, "utf8"));
          return;
        }
        if (ch === "\u0003") return finish(new Error("Đã huỷ / Cancelled (Ctrl+C)."));
        if (ch === "\b" || ch === "\u007f") value = [...value].slice(0, -1).join("");
        else if (ch >= " ") value += ch;
      }
    };
    if (raw) input.setRawMode?.(true);
    input.on("data", onData);
    input.on("end", onEnd);
    input.resume();
  });
}

/** Reads one visible line (a typed confirmation). */
export async function promptLine(labelVi: string, input: Readable, output: Writable): Promise<string> {
  const rl = createInterface({ input, output });
  try {
    return (await rl.question(`${labelVi}: `)).trim();
  } finally {
    rl.close();
  }
}
