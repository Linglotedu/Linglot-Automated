import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { renderTemplate, templateVariables } from "../features/templates.js";
import { fillPersona, PERSONA_DEFAULTS, personaSchema } from "../i18n/persona.js";
import { SettingsRegistry } from "../settings/settings.js";
import { openDatabase } from "../db/database.js";
import { migrate } from "../db/migrate.js";
import { coreMigrations } from "../settings/core-migrations.js";
import { isYesAnswer } from "./pipeline.js";
import { PIPELINE_SETTINGS_DEFAULTS } from "./settings.js";
import { asksIfAutomated, namesIn } from "./pipeline.js";

describe("namesIn (a message that may be meant for the account)", () => {
  const names = ["vinh", "linglot"];
  it("finds Vinh or Linglot anywhere, as a whole word, with or without accents", () => {
    for (const t of ["Vinh ơi check giúp cô", "cô nhờ Vinh check cái này", "check giúp cô nhé Vinh", "hôm nay vinh gửi mấy tin", "@Linglot giúp", "LINGLOT, tạm dừng"]) {
      expect(namesIn(t, names), t).toBe(true);
    }
  });
  it("leaves other words alone", () => {
    for (const t of ["Vinhomes mới mở", "linglots", "hôm nay trời đẹp", "bot ơi tình hình sao"]) expect(namesIn(t, names), t).toBe(false);
  });
});

describe("asksIfAutomated (never answered by the automated side)", () => {
  it("catches the plain ways of asking", () => {
    for (const t of ["Vinh ơi em là bot à?", "có phải bot không vậy", "em có phải người thật không", "is this a bot?", "Are you a real person", "đây là tin tự động hả"]) {
      expect(asksIfAutomated(t), t).toBe(true);
    }
  });
  it("does not take commands or “who are you” for it", () => {
    for (const t of ["Bot đã gửi gì hôm nay", "em là ai vậy", "ai đấy", "dừng bot gửi đi", "lỗi là bot gửi nhầm", "who are you?"]) expect(asksIfAutomated(t), t).toBe(false);
  });
});

describe("the persona's name", () => {
  it("is the only source of the name Vinh: the account's own names are just Linglot", () => {
    expect(PIPELINE_SETTINGS_DEFAULTS.names).toEqual(["linglot"]);
  });

  it("refuses a form of address or a one-letter name, in both languages", () => {
    for (const bad of ["em", "Cô", "chị", "ơi", "dạ", "a", "bạn", "  "]) expect(personaSchema.safeParse({ name: bad, selfPronoun: "em" }).success, bad).toBe(false);
    for (const good of ["Vinh", "Nam", "Thu Hà"]) expect(personaSchema.safeParse({ name: good, selfPronoun: "em" }).success, good).toBe(true);
    const issue = personaSchema.safeParse({ name: "em", selfPronoun: "em" }).error?.issues[0] as { params?: { vi?: string; en?: string } } | undefined;
    expect(issue?.params?.vi).toContain("không dùng làm tên được");
    expect(issue?.params?.en).toContain("cannot be the name");
  });

  it("shows the refusal on the page in the reader's language", () => {
    const dir = mkdtempSync(join(tmpdir(), "persona-"));
    const db = openDatabase(join(dir, "t.db"));
    migrate(db, coreMigrations(), { clock: { now: () => new Date(0) }, ownerOrder: ["core"] });
    const reg = new SettingsRegistry(db, { now: () => new Date(0), logger: { warn: () => undefined } });
    reg.register("persona", personaSchema, PERSONA_DEFAULTS);
    let err: unknown;
    try {
      reg.setOverride("persona", "name", "anh", "admin-page", "test");
    } catch (e) {
      err = e;
    }
    db.close();
    rmSync(dir, { recursive: true, force: true });
    expect(err).toMatchObject({ messageVi: expect.stringContaining("không dùng làm tên được") as unknown, messageEn: expect.stringContaining("cannot be the name") as unknown });
  });
});

describe("answers to a read-back of something with side effects", () => {
  it("take only 'đúng' / 'correct' with the usual particles, not a conversational yes", () => {
    for (const yes of ["đúng", "dạ đúng", "đúng ạ", "đúng rồi", "Vinh đúng rồi em", "correct"]) expect(isYesAnswer(yes, ["vinh"], true), yes).toBe(true);
    for (const no of ["phải rồi em", "phải", "chính xác", "right", "đúng vậy"]) expect(isYesAnswer(no, ["vinh"], true), no).toBe(false);
    expect(isYesAnswer("phải rồi em", ["vinh"])).toBe(true); // still a yes to a read-only "Ý cô là…?"
  });
});

describe("the persona tokens", () => {
  it("fill in the pronoun, its capitalised form and the name; English says I", () => {
    expect(fillPersona("{{Me}} đã gửi. Nhắn {{me}} hoặc gọi {{myName}}.", PERSONA_DEFAULTS, "vi")).toBe("Em đã gửi. Nhắn em hoặc gọi Vinh.");
    expect(fillPersona("{{Me}} sent it, ask {{myName}}.", PERSONA_DEFAULTS, "en")).toBe("I sent it, ask Vinh.");
    expect(fillPersona("{{Me}} là {{myName}}", { name: "Nam", selfPronoun: "mình" }, "vi")).toBe("Mình là Nam");
    expect(fillPersona("{{other}} stays", PERSONA_DEFAULTS, "vi")).toBe("{{other}} stays");
  });

  it("pass through a template untouched and need no data", () => {
    expect(renderTemplate("{{Me}} thấy {{n}} nhóm.", { n: 2 }, "vi")).toBe("{{Me}} thấy 2 nhóm.");
    expect(templateVariables("{{Me}} thấy {{n}} nhóm, {{myName}}.")).toEqual(["n"]);
  });
});
