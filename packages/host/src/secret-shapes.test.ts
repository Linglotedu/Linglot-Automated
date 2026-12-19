import { describe, expect, it } from "vitest";
import { secretShapeProblem } from "./secret-shapes.js";

const TOKEN = "123456789:AAH-abcdefghijklmnopqrstuvwxyz012";
const GEMINI = "AIzaSyA-abcdefghijklmnopqrstuvwxyz";

describe("secretShapeProblem", () => {
  it("accepts each key in its own shape", () => {
    expect(secretShapeProblem("TELEGRAM_BOT_TOKEN", TOKEN)).toBeUndefined();
    expect(secretShapeProblem("TELEGRAM_CHAT_ID", "-1001234567890")).toBeUndefined();
    expect(secretShapeProblem("TELEGRAM_CHAT_ID", "987654321")).toBeUndefined();
    expect(secretShapeProblem("AI_GEMINI_KEY", GEMINI)).toBeUndefined();
    expect(secretShapeProblem("AI_GEMINI_KEY", "AQ.Ab8RN6abcdefghij-klmnopqrstuvwxyz_0123456789.ABCD")).toBeUndefined(); // newer AI Studio form
    expect(secretShapeProblem("AI_GEMINI_KEY", "AQ.short")).toBeDefined();
    expect(secretShapeProblem("HEALTHCHECK_URL", "https://hc-ping.com/0f3a2b1c-1111-2222-3333-444455556666")).toBeUndefined();
    expect(secretShapeProblem("SMTP_URL", "anything")).toBeUndefined(); // no known shape
  });

  it("names the key a mis-pasted value looks like, in both languages", () => {
    expect(secretShapeProblem("AI_GEMINI_KEY", TOKEN)).toEqual({
      vi: "Giá trị này giống mã bot Telegram, không phải khoá AI Gemini. Chưa lưu. Hãy dán đúng khoá AI Gemini.",
      en: "This looks like the Telegram bot token, not the Gemini AI key. Not saved. Paste the Gemini AI key itself.",
    });
    expect(secretShapeProblem("TELEGRAM_BOT_TOKEN", "-100123")?.vi).toContain("giống mã cuộc trò chuyện Telegram");
  });

  it("refuses a value of no known shape, and a plain http URL", () => {
    expect(secretShapeProblem("TELEGRAM_CHAT_ID", "12a34")?.en).toBe("This does not have the shape of the Telegram chat ID. Not saved. Copy it again in full, with no extra spaces.");
    expect(secretShapeProblem("HEALTHCHECK_URL", "http://hc-ping.com/abc")).toBeDefined();
    expect(secretShapeProblem("TELEGRAM_BOT_TOKEN", "123:short")).toBeDefined();
  });
});
