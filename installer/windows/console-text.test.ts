import { describe, expect, it } from "vitest";
import { bilingual, consoleText } from "./console-text.js";
import { INSTALL_KEYS } from "./keys.js";
import { secretShapeProblem } from "@linglot/host";

describe("consoleText", () => {
  it("removes every Vietnamese tone mark and maps d-bar", () => {
    expect(consoleText("Kiểm tra máy… Đừng đóng cửa sổ này, đã lưu")).toBe("Kiem tra may... Dung dong cua so nay, da luu");
    expect(consoleText("ƯỚC ƠỊ Ữ")).toBe("UOC OI U");
  });

  it("turns typographic quotes and dashes into ASCII and leaves ASCII alone", () => {
    expect(consoleText("“Cai dat” – ‘x’")).toBe('"Cai dat" - \'x\'');
    expect(consoleText("plain text 123 / ok")).toBe("plain text 123 / ok");
  });

  it("makes every key label and missing-key text ASCII", () => {
    for (const k of INSTALL_KEYS) {
      for (const t of [k.labelVi, k.labelEn, k.missingVi, k.missingEn]) expect(consoleText(t)).toMatch(/^[\x00-\x7F]*$/);
    }
  });

  it("makes the key refusal texts ASCII", () => {
    for (const [name, value] of [["AI_GEMINI_KEY", "x"], ["TELEGRAM_BOT_TOKEN", "123"], ["TELEGRAM_CHAT_ID", "abc"], ["HEALTHCHECK_URL", "http://a"]] as const) {
      const p = secretShapeProblem(name, value);
      expect(p).toBeDefined();
      expect(consoleText(p?.vi ?? "")).toMatch(/^[\x00-\x7F]*$/);
      expect(consoleText(p?.en ?? "")).toMatch(/^[\x00-\x7F]*$/);
    }
  });
});

describe("bilingual", () => {
  it("joins a short pair on one line and splits a long pair into two lines", () => {
    expect(bilingual("Da luu.", "Saved.")).toEqual(["Da luu. / Saved."]);
    const vi = `  ${"a".repeat(50)}`;
    const en = "b".repeat(50);
    expect(bilingual(vi, en)).toEqual([vi, `  ${en}`]);
  });
});
