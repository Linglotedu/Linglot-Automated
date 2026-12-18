import { z } from "zod";
import type { FieldMeta, SettingsRegistry } from "../settings/settings.js";
import { splitText } from "../outbox/split.js";

/** A language the bot writes in. */
export type Lang = "vi" | "en";
/** What an audience reads: one language, or Vietnamese first and English after it in the same message. */
export type LangMode = "vi" | "en" | "vi+en";
export const LANG_MODES = ["vi", "en", "vi+en"] as const satisfies readonly LangMode[];
/** The same words in both languages. */
export type Bi = { vi: string; en: string };

/** Who reads a message (the outbox derives it from the directory; a feature never passes it). */
export type LangAudience = "control" | "staff" | "family";

export const bi = (vi: string, en: string): Bi => ({ vi, en });

/** True for `{ vi: string, en: string }` (a template value that renders per language). */
export function isBi(v: unknown): v is Bi {
  return v !== null && typeof v === "object" && !Array.isArray(v) && typeof (v as Bi).vi === "string" && typeof (v as Bi).en === "string";
}

/** The blank line that separates the Vietnamese from the English in a `vi+en` message. */
export const LANG_SEPARATOR = "\n\n";

/**
 * The text for `mode`. Without an English text (a person's own words, for example a broadcast body) the Vietnamese
 * text is used in every mode; an English text equal to the Vietnamese one is not repeated.
 */
export function pickText(vi: string, en: string | undefined, mode: LangMode): string {
  if (en === undefined || en === "" || en === vi) return vi;
  if (mode === "vi") return vi;
  if (mode === "en") return en;
  return `${vi}${LANG_SEPARATOR}${en}`;
}

export const pickBi = (b: Bi, mode: LangMode): string => pickText(b.vi, b.en, mode);

/**
 * The parts to send for `mode`, each at most `max` characters (M13). A `vi+en` message that fits is one part; one that
 * does not is split per language, so a part never holds the end of the Vietnamese and the start of the English, and each
 * language is split on line boundaries only.
 */
export function composeParts(vi: string, en: string | undefined, mode: LangMode, max: number): string[] {
  const whole = pickText(vi, en, mode);
  if (whole.length <= max) return [whole];
  if (mode !== "vi+en" || en === undefined || en === "" || en === vi) return splitText(whole, max);
  return [...splitText(vi, max), ...splitText(en, max)];
}

// --- the language setting --------------------------------------------------------------------------------------------

export const LANGUAGE_SCOPE = "language";
const zMode = z.enum(LANG_MODES);
export const languageSettingsSchema = z.object({ control: zMode, staff: zMode, family: zMode });
export type LanguageSettings = z.infer<typeof languageSettingsSchema>;
export const LANGUAGE_DEFAULTS: LanguageSettings = { control: "vi+en", staff: "vi+en", family: "vi" };

const OPTIONS_VI: Record<LangMode, string> = { vi: "Tiếng Việt", en: "Tiếng Anh", "vi+en": "Song ngữ (tiếng Việt trước, tiếng Anh sau)" };
const OPTIONS_EN: Record<LangMode, string> = { vi: "Vietnamese", en: "English", "vi+en": "Bilingual (Vietnamese first, then English)" };

export const LANGUAGE_FIELDS: Record<string, FieldMeta> = {
  control: { labelVi: "Ngôn ngữ tin gửi vào nhóm điều hành, nhóm thử nghiệm, Telegram và e-mail", labelEn: "Language of messages to the control and test groups, Telegram and e-mail", edit: "page", optionsVi: OPTIONS_VI, optionsEn: OPTIONS_EN },
  staff: { labelVi: "Ngôn ngữ tin gửi cho nhân viên", labelEn: "Language of messages to staff", edit: "page", optionsVi: OPTIONS_VI, optionsEn: OPTIONS_EN },
  family: { labelVi: "Ngôn ngữ tin gửi cho học viên và phụ huynh", labelEn: "Language of messages to students and parents", edit: "page", optionsVi: OPTIONS_VI, optionsEn: OPTIONS_EN },
};

export function registerLanguageSettings(registry: SettingsRegistry): void {
  registry.register(LANGUAGE_SCOPE, languageSettingsSchema, LANGUAGE_DEFAULTS, { fields: LANGUAGE_FIELDS });
}

/** The language of `audience`; the defaults when the scope is not registered (a test wiring parts of the core). */
export function langOf(settings: Pick<SettingsRegistry, "effective">, audience: LangAudience): LangMode {
  try {
    return settings.effective<LanguageSettings>(LANGUAGE_SCOPE)[audience];
  } catch {
    return LANGUAGE_DEFAULTS[audience];
  }
}

/** `{ text, textEn }` for an outgoing message written in both languages. */
export const biText = (b: Bi): { text: string; textEn: string } => ({ text: b.vi, textEn: b.en });

/** `{ messageVi, messageEn }` for an action's reply written in both languages. */
export const biMessage = (b: Bi): { messageVi: string; messageEn: string } => ({ messageVi: b.vi, messageEn: b.en });

/** The same text in both languages (a person's own words, a name, a code). */
export const same = (s: string): Bi => ({ vi: s, en: s });
