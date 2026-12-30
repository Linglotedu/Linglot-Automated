import type { SecretName } from "./types.js";

/** A refusal in both languages. */
export type ShapeProblem = { vi: string; en: string };

const SHAPES: Partial<Record<SecretName, { re: RegExp; vi: string; en: string }>> = {
  TELEGRAM_BOT_TOKEN: { re: /^\d+:[\w-]{30,}$/, vi: "mã bot Telegram", en: "the Telegram bot token" },
  TELEGRAM_CHAT_ID: { re: /^-?\d+$/, vi: "mã cuộc trò chuyện Telegram", en: "the Telegram chat ID" },
  // Google issues two forms: the older "AIza…" and the newer "AQ.…" (with dots) from AI Studio.
  AI_GEMINI_KEY: { re: /^(AIza[\w-]{20,}|AQ\.[\w.-]{20,})$/, vi: "khoá AI Gemini", en: "the Gemini AI key" },
  AI_GEMINI_FREE_KEY: { re: /^(AIza[\w-]{20,}|AQ\.[\w.-]{20,})$/, vi: "khoá AI Gemini", en: "the Gemini AI key" },
  HEALTHCHECK_URL: { re: /^https:\/\/[^\s/?#]+\.[^\s/?#]+(\/\S*)?$/i, vi: "đường dẫn kiểm tra từ xa", en: "the remote check URL" },
};

/** True when `value` has the shape of `name`, or `name` has no known shape. */
export const hasSecretShape = (name: string, value: string): boolean => SHAPES[name as SecretName]?.re.test(value.trim()) ?? true;

/**
 * Why `value` cannot be `name` (Telegram token and chat ID, Gemini key, remote check URL), or undefined when it can.
 * When the value looks like another known key, the text says which one: the keys are pasted one after the other.
 */
export function secretShapeProblem(name: string, value: string): ShapeProblem | undefined {
  const want = SHAPES[name as SecretName];
  const v = value.trim();
  if (!want || want.re.test(v)) return undefined;
  const other = Object.entries(SHAPES).find(([n, s]) => n !== name && s.re.test(v))?.[1];
  if (other) {
    return {
      vi: `Giá trị này giống ${other.vi}, không phải ${want.vi}. Chưa lưu. Hãy dán đúng ${want.vi}.`,
      en: `This looks like ${other.en}, not ${want.en}. Not saved. Paste ${want.en} itself.`,
    };
  }
  return {
    vi: `Giá trị này không đúng dạng của ${want.vi}. Chưa lưu. Hãy chép lại cho đủ, không thừa khoảng trắng.`,
    en: `This does not have the shape of ${want.en}. Not saved. Copy it again in full, with no extra spaces.`,
  };
}
