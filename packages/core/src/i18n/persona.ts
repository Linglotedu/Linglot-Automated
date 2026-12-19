import { z } from "zod";
import type { SettingsRegistry } from "../settings/settings.js";

/**
 * Who the Zalo account speaks as. The account "Linglot" is shared with a real staff member (default Vinh), and the
 * automated replies stand in for him: they refer to themselves with `selfPronoun` ("em") or `name`, never as a bot and
 * never as "Linglot". Setting scope `persona`, editable on the dashboard.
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
  selfPronoun: z.string().min(1).max(20),
});
export type PersonaSettings = z.infer<typeof personaSchema>;
export const PERSONA_DEFAULTS: PersonaSettings = { name: "Vinh", selfPronoun: "em" };
export const PERSONA_SCOPE = "persona";

/** The template names filled in by the outbox, not by the template's data. */
export const PERSONA_TOKENS = ["me", "Me", "myName"] as const;

export function registerPersonaSettings(registry: SettingsRegistry): void {
  registry.register(PERSONA_SCOPE, personaSchema, PERSONA_DEFAULTS, {
    fields: {
      name: { labelVi: "Tên người mà tài khoản Zalo trả lời thay (ví dụ Vinh)", labelEn: "Name of the staff member the Zalo account answers for (e.g. Vinh)", edit: "page" },
      selfPronoun: { labelVi: "Tài khoản tự xưng là (ví dụ em, mình)", labelEn: "How the account refers to itself in Vietnamese (the pronoun Vinh would use)", edit: "page" },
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

/** Fills the persona tokens of a text the account says. Only the three exact tokens change; nothing else is touched. */
export function fillPersona(text: string, p: PersonaSettings, lang: "vi" | "en"): string {
  if (!text.includes("{{")) return text;
  const me = lang === "en" ? "I" : p.selfPronoun;
  const Me = lang === "en" ? "I" : cap(p.selfPronoun);
  return text.replaceAll("{{me}}", me).replaceAll("{{Me}}", Me).replaceAll("{{myName}}", p.name);
}
