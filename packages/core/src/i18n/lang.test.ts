import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { outboxFixture } from "../outbox/fixture.test-helper.js";
import { Outbox } from "../outbox/outbox.js";
import { formatAlertMail, formatAlertText } from "../alerts/sinks.js";
import { renderTemplate, templateVariables } from "../features/templates.js";
import { composeParts, LANGUAGE_DEFAULTS, LANGUAGE_FIELDS, LANGUAGE_SCOPE, pickText, registerLanguageSettings, type LangAudience } from "./lang.js";

describe("pickText", () => {
  it("writes Vietnamese, English, or Vietnamese then a blank line then English", () => {
    expect(pickText("Xin chào", "Hello", "vi")).toBe("Xin chào");
    expect(pickText("Xin chào", "Hello", "en")).toBe("Hello");
    expect(pickText("Xin chào", "Hello", "vi+en")).toBe("Xin chào\n\nHello");
  });

  it("uses the one text there is (a person's own words) and never repeats an identical English", () => {
    expect(pickText("Mai nghỉ học.", undefined, "en")).toBe("Mai nghỉ học.");
    expect(pickText("#A1", "#A1", "vi+en")).toBe("#A1");
  });
});

describe("composeParts (M13 split)", () => {
  it("keeps a short bilingual message as one message", () => {
    expect(composeParts("Một", "One", "vi+en", 100)).toEqual(["Một\n\nOne"]);
  });

  it("splits a long bilingual message per language, so no part ends in Vietnamese and goes on in English", () => {
    const vi = Array.from({ length: 6 }, (_, i) => `Dòng tiếng Việt số ${i}.`).join("\n");
    const en = Array.from({ length: 6 }, (_, i) => `English line number ${i}.`).join("\n");
    const parts = composeParts(vi, en, "vi+en", 60);
    expect(parts.length).toBeGreaterThan(2);
    for (const p of parts) {
      expect(p.length).toBeLessThanOrEqual(60);
      const hasVi = /Dòng/.test(p);
      const hasEn = /English/.test(p);
      expect(hasVi && hasEn, `a part mixes the languages: ${p}`).toBe(false);
    }
    expect(parts.join("\n")).toBe(`${vi}\n${en}`);
  });

  it("splits one language on line boundaries only", () => {
    expect(composeParts("aaaa\nbbbb", "cccc", "vi", 6)).toEqual(["aaaa", "bbbb"]);
  });
});

describe("language setting", () => {
  it("defaults to Vietnamese for everyone, with labels and options in both languages", () => {
    expect(LANGUAGE_DEFAULTS).toEqual({ control: "vi", staff: "vi", family: "vi" });
    for (const f of Object.values(LANGUAGE_FIELDS)) {
      expect(f.edit).toBe("page");
      expect(Object.keys(f.optionsVi ?? {})).toEqual(["vi", "en", "vi+en"]);
      expect(Object.keys(f.optionsEn ?? {})).toEqual(["vi", "en", "vi+en"]);
      expect(f.labelEn.length).toBeGreaterThan(0);
    }
  });
});

describe("the outbox writes each audience's language", () => {
  let fx: ReturnType<typeof outboxFixture>;
  const clock = { now: () => new Date("2026-12-18T03:00:00Z") };
  const audiences: Record<string, LangAudience> = { control: "control", staff: "staff", family: "family" };
  let outbox: Outbox;
  beforeEach(() => {
    fx = outboxFixture(clock);
    registerLanguageSettings(fx.settings);
    outbox = new Outbox(fx.db, { clock, settings: fx.settings, audienceOf: (t) => audiences[t] });
  });
  afterEach(() => fx.cleanup());
  const send = (threadId: string, key: string): string => {
    const r = outbox.enqueue({ threadId, threadKind: "group", text: "Đã duyệt #A1.", textEn: "#A1 approved." }, { priority: 1, idempotencyKey: key, feature: "t", correlationId: "c" });
    const item = outbox.get(r.id)!;
    expect(item.message).not.toHaveProperty("textEn");
    return item.message.text!;
  };

  it("Vietnamese by default, both languages when chosen", () => {
    expect(send("control", "a")).toBe("Đã duyệt #A1.");
    expect(send("staff", "b")).toBe("Đã duyệt #A1.");
    fx.settings.setOverride(LANGUAGE_SCOPE, "control", "vi+en", "admin-page", "test");
    expect(send("control", "d")).toBe("Đã duyệt #A1.\n\n#A1 approved.");
    expect(send("family", "c")).toBe("Đã duyệt #A1.");
  });

  it("follows the setting, and treats a thread nobody knows as family", () => {
    fx.settings.setOverride(LANGUAGE_SCOPE, "control", "en", "admin-page", "test");
    fx.settings.setOverride(LANGUAGE_SCOPE, "family", "vi+en", "admin-page", "test");
    expect(send("control", "a")).toBe("#A1 approved.");
    expect(send("nobody", "b")).toBe("Đã duyệt #A1.\n\n#A1 approved.");
  });

  it("splits a long bilingual message into parts that never mix the languages", () => {
    const vi = Array.from({ length: 80 }, (_, i) => `Dòng ${i}: nội dung tiếng Việt khá dài để vượt giới hạn.`).join("\n");
    const en = Array.from({ length: 80 }, (_, i) => `Line ${i}: a fairly long English text to pass the limit.`).join("\n");
    outbox.enqueue({ threadId: "control", threadKind: "group", text: vi, textEn: en }, { priority: 1, idempotencyKey: "long", feature: "t", correlationId: "c" });
    const parts = outbox.pending().map((i) => i.message.text!);
    expect(parts.length).toBeGreaterThan(2);
    for (const p of parts) expect(/Dòng/.test(p) && /Line/.test(p)).toBe(false);
  });
});

describe("templates in two languages", () => {
  it("renders a { vi, en } value in the template's own language", () => {
    const data = { state: { vi: "chạy bình thường", en: "running normally" }, items: [{ vi: "một", en: "one" }], flag: { vi: "", en: "" } };
    expect(renderTemplate("Bot {{state}}: {{#each items}}{{this}}{{/each}}{{#if flag}}!{{/if}}", data, "vi")).toBe("Bot chạy bình thường: một");
    expect(renderTemplate("Bot {{state}}: {{#each items}}{{this}}{{/each}}{{#if flag}}!{{/if}}", data, "en")).toBe("Bot running normally: one");
  });

  it("names the data a template reads at its top level", () => {
    expect(templateVariables("{{a}} {{b.c}} {{#each xs}}{{y}} {{this}}{{/each}}{{#if f}}{{g}}{{/if}}")).toEqual(["a", "b", "f", "g", "xs"]);
  });
});

describe("alert texts follow the control room's language", () => {
  const a = { level: "warn" as const, key: "k", titleVi: "Đồng hồ lệch", detailVi: "Chỉnh giờ.", titleEn: "Clock is wrong", detailEn: "Fix the time.", at: new Date() };
  it("Telegram", () => {
    expect(formatAlertText(a, "vi+en")).toBe("🟠 Đồng hồ lệch\nChỉnh giờ.\n\nClock is wrong\nFix the time.");
    expect(formatAlertText(a, "en")).toBe("🟠 Clock is wrong\nFix the time.");
  });
  it("e-mail", () => {
    expect(formatAlertMail(a, "vi+en")).toEqual({ subject: "[Linglot] Đồng hồ lệch / Clock is wrong", text: "Chỉnh giờ.\n\nFix the time." });
    expect(formatAlertMail(a, "vi")).toEqual({ subject: "[Linglot] Đồng hồ lệch", text: "Chỉnh giờ." });
  });
});

describe("a Telegram alert stays under Telegram's limit", () => {
  it("keeps the Vietnamese whole and cuts the English to fit", () => {
    const long = "x".repeat(3500);
    const text = formatAlertText({ level: "warn", key: "k", titleVi: "Lỗi", detailVi: long, titleEn: "Error", detailEn: long, at: new Date() }, "vi+en");
    expect(text.length).toBeLessThanOrEqual(4000);
    expect(text).toContain(`Lỗi\n${long}`);
    expect(text.endsWith("…")).toBe(true);
  });

  it("never cuts an emoji in half (no lone surrogate)", () => {
    for (let shift = 0; shift < 4; shift++) {
      const detailEn = `${"y".repeat(400 + shift)}${"👍".repeat(2000)}`;
      const text = formatAlertText({ level: "warn", key: "k", titleVi: "Lỗi", detailVi: "x".repeat(3000), titleEn: "Error", detailEn, at: new Date() }, "vi+en");
      expect(text.length).toBeLessThanOrEqual(4000);
      expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(text), `shift ${shift}`).toBe(false);
    }
  });
});
