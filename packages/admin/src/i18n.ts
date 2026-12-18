import { escapeHtml, raw, type Safe } from "./html.js";

/** A text of the admin page in both languages. Every person-facing string of the page is one of these (see strings.ts). */
export type T = { readonly vi: string; readonly en: string };

/** What the page shows: Vietnamese, English, or both (Vietnamese first, English smaller and grey under it). */
export type UiLang = "vi" | "en" | "both";
export const UI_LANGS: readonly UiLang[] = ["vi", "en", "both"];
export const DEFAULT_UI_LANG: UiLang = "both";

/** The browser's choice, remembered in a cookie. It is a preference of that browser: not a setting, not audited. */
export const LANG_COOKIE = "lgl_lang";
/** The path that switches the language and goes back to the page it came from. */
export const LANG_PATH = "/ngon-ngu";

export const uiLangOf = (cookie: string | undefined): UiLang => (UI_LANGS.includes(cookie as UiLang) ? (cookie as UiLang) : DEFAULT_UI_LANG);

/** A `T` as HTML: one language, or both with the English in a grey `span.en` the stylesheet puts under the Vietnamese. */
export function say(lang: UiLang, t: T): Safe {
  if (lang === "vi") return raw(escapeHtml(t.vi));
  if (lang === "en") return raw(escapeHtml(t.en));
  if (t.vi === t.en) return raw(escapeHtml(t.vi));
  return raw(`${escapeHtml(t.vi)}<span class="en" lang="en">${escapeHtml(t.en)}</span>`);
}

/**
 * A `T` as plain text, where no markup is allowed (an attribute, an `<option>`, the page title, a plain-text answer):
 * one language, or "Vietnamese / English".
 */
export function plain(lang: UiLang, t: T): string {
  if (lang === "vi") return t.vi;
  if (lang === "en") return t.en;
  return t.vi === t.en ? t.vi : `${t.vi} / ${t.en}`;
}

/** The same text in both languages (a name, a code, a number). */
export const same = (s: string): T => ({ vi: s, en: s });
