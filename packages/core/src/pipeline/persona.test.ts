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
import { PIPELINE_SETTINGS_DEFAULTS } from "./settings.js";
import { namesIn } from "./pipeline.js";

describe("namesIn (a message that may be meant for the account)", () => {
  const names = ["vinh", "linglot"];
  it("tells him from a person with his name", () => {
    for (const t of ["cậu Vinh ơi mai cậu rảnh không", "@Cậu Vinh xem giúp", "nhờ chú Vinh nhé", "Bác Vinh vào nhóm rồi"]) expect(namesIn(t, ["vinh"]), t).toBe(false);
    for (const t of ["thầy Vinh ơi", "em Vinh chấm giúp", "cậu Vinh hỏi, Vinh trả lời đi", "câu Vinh chấm sai"]) expect(namesIn(t, ["vinh"]), t).toBe(true);
  });

  it("finds Vinh or Linglot anywhere, as a whole word, with or without accents", () => {
    for (const t of ["Vinh ơi check giúp cô", "cô nhờ Vinh check cái này", "check giúp cô nhé Vinh", "hôm nay vinh gửi mấy tin", "@Linglot giúp", "LINGLOT, tạm dừng"]) {
      expect(namesIn(t, names), t).toBe(true);
    }
  });
  it("leaves other words alone", () => {
    for (const t of ["Vinhomes mới mở", "linglots", "hôm nay trời đẹp", "bot ơi tình hình sao"]) expect(namesIn(t, names), t).toBe(false);
  });
});

describe("the persona's name", () => {
  it("is the only source of the name Vinh: the account's own names are just Linglot", () => {
    expect(PIPELINE_SETTINGS_DEFAULTS.names).toEqual(["linglot"]);
  });

  it("refuses a form of address or a one-letter name, in both languages", () => {
    for (const bad of ["em", "Cô", "chị", "ơi", "dạ", "a", "bạn", "  "]) expect(personaSchema.safeParse({ ...PERSONA_DEFAULTS, name: bad }).success, bad).toBe(false);
    for (const good of ["Vinh", "Nam", "Thu Hà"]) expect(personaSchema.safeParse({ ...PERSONA_DEFAULTS, name: good }).success, good).toBe(true);
    const issue = personaSchema.safeParse({ ...PERSONA_DEFAULTS, name: "em" }).error?.issues[0] as { params?: { vi?: string; en?: string } } | undefined;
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

describe("the persona tokens", () => {
  it("fill in the pronoun, its capitalised form and the name; English says I", () => {
    expect(fillPersona("{{Me}} đã gửi. Nhắn {{me}} hoặc gọi {{myName}}.", PERSONA_DEFAULTS, "vi")).toBe("Em đã gửi. Nhắn em hoặc gọi Vinh.");
    expect(fillPersona("{{Me}} sent it, ask {{myName}}.", PERSONA_DEFAULTS, "en")).toBe("I sent it, ask Vinh.");
    expect(fillPersona("{{Me}} là {{myName}}", { ...PERSONA_DEFAULTS, name: "Nam", selfPronoun: "mình" }, "vi")).toBe("Mình là Nam");
    expect(fillPersona("{{other}} stays", PERSONA_DEFAULTS, "vi")).toBe("{{other}} stays");
  });

  it("pass through a template untouched and need no data", () => {
    expect(renderTemplate("{{Me}} thấy {{n}} nhóm.", { n: 2 }, "vi")).toBe("{{Me}} thấy 2 nhóm.");
    expect(templateVariables("{{Me}} thấy {{n}} nhóm, {{myName}}.")).toEqual(["n"]);
  });
});

describe("forms of address by audience (settings persona.*)", () => {
  it("default: em to staff (thầy cô) and parents (gia đình), thầy/em to students; a staff member's own title wins in a DM", () => {
    const t = "{{Me}} nhắn {{you}}. {{You}} xem giúp {{me}}.";
    expect(fillPersona(t, PERSONA_DEFAULTS, "vi", "staff")).toBe("Em nhắn thầy cô. Thầy cô xem giúp em.");
    expect(fillPersona(t, PERSONA_DEFAULTS, "vi", "parent")).toBe("Em nhắn gia đình. Gia đình xem giúp em.");
    expect(fillPersona(t, PERSONA_DEFAULTS, "vi", "student")).toBe("Thầy nhắn em. Em xem giúp thầy.");
    const p = { ...PERSONA_DEFAULTS, titles: { "u-lan": "cô" } };
    expect(fillPersona(t, p, "vi", "staff", "u-lan")).toBe("Em nhắn cô. Cô xem giúp em.");
    expect(fillPersona(t, p, "en", "student")).toBe("I nhắn you. You xem giúp I.");
  });

  it("refuses an address that is not a word", () => {
    expect(personaSchema.safeParse({ ...PERSONA_DEFAULTS, studentSelf: "anh!" }).success).toBe(false);
    expect(personaSchema.safeParse({ ...PERSONA_DEFAULTS, staffAddress: "" }).success).toBe(false);
    expect(personaSchema.safeParse({ ...PERSONA_DEFAULTS, parentAddress: "anh/chị" }).success).toBe(true);
  });
});
