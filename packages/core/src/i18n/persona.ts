import { z } from "zod";
import type { SettingsRegistry } from "../settings/settings.js";

/**
 * Who the Zalo account speaks as: Vinh, a young man, a teaching assistant of Linglot; he says no more about himself. Asked
 * whether he is a bot he says honestly that he is automated. He refers to himself with `selfPronoun` ("em") or `name`; in the
 * families' groups he is "thầy" to everyone, student or parent (the management's word: one form there, never two). Setting scope `persona`, editable on the dashboard.
 *
 * The one helper for the self-reference is a token in the Vietnamese text of anything the account says:
 * `{{me}}` (the pronoun: "em"), `{{Me}}` (the same at the start of a sentence: "Em") and `{{myName}}` ("Vinh").
 * Templates may use them like any variable (they need no data and no sample); code writes them into its strings.
 * The outbox fills them in when a message is queued, so drafts, approvals and replies all read the same. In English
 * text `{{me}}` and `{{Me}}` become "I".
 */
/** Words that address or answer someone: a persona name like these would make ordinary talk look like it calls the account. */
const NOT_A_NAME = new Set([
  "co", "chi", "anh", "em", "ban", "minh", "oi", "a", "da", "vang", "thay", "con", "chau", "ong", "ba", "bac", "chu", "di", "cau",
  "toi", "tao", "may", "no", "ho", "nha", "nhe", "ha", "u", "ok", "bot", "ad", "admin",
]);
const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/giu, "d").toLowerCase().trim();

/** A form of address ("em", "anh/chị", "cô"): letters, with a space or "/" between words. */
const address = (what: { vi: string; en: string }) =>
  z.string().max(20).superRefine((v, ctx) => {
    if (!/^\p{L}+(?:[ /]\p{L}+)*$/u.test(v.normalize("NFC").trim())) {
      ctx.addIssue({
        code: "custom",
        message: `persona: ${what.en} must be a form of address such as "em" or "anh/chị"`,
        params: {
          vi: `"${v}" không dùng được cho ${what.vi}: cần một cách xưng hô như “em”, “anh”, “anh/chị” (chỉ chữ cái, dấu cách hoặc “/”).`,
          en: `"${v}" cannot be used for ${what.en}: use a form of address such as “em”, “anh” or “anh/chị” (letters, spaces or “/” only).`,
        },
      });
    }
  });

export const personaSchema = z.object({
  name: z.string().max(40).superRefine((v, ctx) => {
    const letters = (v.match(/\p{L}/gu) ?? []).length;
    if (letters < 2 || NOT_A_NAME.has(fold(v))) {
      ctx.addIssue({
        code: "custom",
        message: "persona.name must be a real name of at least 2 letters, not a form of address",
        params: {
          vi: `"${v}" không dùng làm tên được: cần một tên thật, ít nhất 2 chữ cái, không phải từ xưng hô hay từ đệm (cô, chị, anh, em, bạn, mình, ơi, ạ, dạ…).`,
          en: `"${v}" cannot be the name: use a real name of at least 2 letters, not a Vietnamese form of address or particle (the words for “you”, “I”, “hey”, “yes”…).`,
        },
      });
    }
  }),
  /** How the account calls itself to staff and the management. */
  selfPronoun: address({ vi: "cách tự xưng với nhân viên", en: "the pronoun used with staff" }),
  /** How it calls staff and the management, unless `titles` names the person's own title. */
  staffAddress: address({ vi: "cách gọi nhân viên", en: "how staff are addressed" }),
  parentSelf: address({ vi: "cách tự xưng với phụ huynh", en: "the pronoun used with parents" }),
  parentAddress: address({ vi: "cách gọi phụ huynh", en: "how parents are addressed" }),
  studentSelf: address({ vi: "cách tự xưng với học viên", en: "the pronoun used with students" }),
  studentAddress: address({ vi: "cách gọi học viên", en: "how students are addressed" }),
  /** A staff member's own title by Zalo id ("cô", "anh", "chị"); read-only on the page because it holds ids. */
  titles: z.record(z.string().min(1), address({ vi: "danh xưng", en: "a title" })),
});
export type PersonaSettings = z.infer<typeof personaSchema>;
export const PERSONA_DEFAULTS: PersonaSettings = {
  name: "Vinh", selfPronoun: "em", staffAddress: "thầy cô", parentSelf: "thầy", parentAddress: "gia đình", studentSelf: "thầy", studentAddress: "em", titles: {},
};
export const PERSONA_SCOPE = "persona";

/** The template names filled in by the outbox, not by the template's data. */
export const PERSONA_TOKENS = ["me", "Me", "myName", "you", "You"] as const;

export function registerPersonaSettings(registry: SettingsRegistry): void {
  registry.register(PERSONA_SCOPE, personaSchema, PERSONA_DEFAULTS, {
    fields: {
      name: { labelVi: "Tên người mà tài khoản Zalo trả lời thay (ví dụ Vinh)", labelEn: "Name of the staff member the Zalo account answers for (e.g. Vinh)", edit: "page" },
      selfPronoun: { labelVi: "Tự xưng với nhân viên và ban quản lý (ví dụ em)", labelEn: "How the account refers to itself with staff and the management (Vietnamese pronoun)", edit: "page" },
      staffAddress: { labelVi: "Gọi nhân viên là (khi chưa biết danh xưng, ví dụ thầy cô)", labelEn: "How staff are addressed (Vietnamese form of address)", edit: "page" },
      parentSelf: { labelVi: "Tự xưng với phụ huynh (ví dụ thầy)", labelEn: "How the account refers to itself with parents (Vietnamese pronoun)", edit: "page" },
      parentAddress: { labelVi: "Gọi phụ huynh là (khi chưa biết danh xưng, ví dụ gia đình)", labelEn: "How parents are addressed (Vietnamese form of address)", edit: "page" },
      studentSelf: { labelVi: "Tự xưng với học viên (ví dụ thầy)", labelEn: "How the account refers to itself with students (Vietnamese pronoun)", edit: "page" },
      studentAddress: { labelVi: "Gọi học viên là (ví dụ em)", labelEn: "How students are addressed (Vietnamese form of address)", edit: "page" },
      titles: { labelVi: "Danh xưng riêng của từng nhân viên (cô, anh, chị), theo Zalo", labelEn: "Each staff member's own Vietnamese title, by Zalo id", edit: "readonly" },
    },
  });
}

/** The persona in force, or the defaults where the scope is not registered (a bare test setup). */
export function personaOf(settings: Pick<SettingsRegistry, "effective">): PersonaSettings {
  try {
    return settings.effective<PersonaSettings>(PERSONA_SCOPE);
  } catch {
    return PERSONA_DEFAULTS;
  }
}

const cap = (s: string): string => s.charAt(0).toLocaleUpperCase("vi") + s.slice(1);

/** Who reads a message, for the forms of address: staff and the management, a parent, or a student. */
export type ToneAudience = "staff" | "parent" | "student";

/**
 * How the account calls itself and the reader. `zaloId`: the reader, when known (a direct message): a staff member's
 * own title (`titles`) wins over the default.
 */
function addressFor(p: PersonaSettings, audience: ToneAudience, zaloId?: string): { self: string; other: string } {
  switch (audience) {
    case "parent":
      return { self: p.parentSelf, other: p.parentAddress };
    case "student":
      return { self: p.studentSelf, other: p.studentAddress };
    default:
      return { self: p.selfPronoun, other: (zaloId !== undefined ? p.titles[zaloId] : undefined) ?? p.staffAddress };
  }
}

/**
 * Fills the persona tokens of a text the account says: `{{me}}`/`{{Me}}` (self), `{{you}}`/`{{You}}` (the reader) per
 * audience (default staff), and `{{myName}}`. Only these exact tokens change. English says "I" and "you".
 */
export function fillPersona(text: string, p: PersonaSettings, lang: "vi" | "en", audience: ToneAudience = "staff", zaloId?: string): string {
  if (!text.includes("{{")) return text;
  const a = addressFor({ ...PERSONA_DEFAULTS, ...p }, audience, zaloId);
  const me = lang === "en" ? "I" : a.self;
  const Me = lang === "en" ? "I" : cap(a.self);
  const you = lang === "en" ? "you" : a.other;
  const You = lang === "en" ? "You" : cap(a.other);
  return text.replaceAll("{{me}}", me).replaceAll("{{Me}}", Me).replaceAll("{{you}}", you).replaceAll("{{You}}", You).replaceAll("{{myName}}", p.name);
}
