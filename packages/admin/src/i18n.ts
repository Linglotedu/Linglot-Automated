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

const strong = (escaped: string): string => escaped.replace(/\*([^*\n]+)\*/gu, "<strong>$1</strong>");

/**
 * `say` for a text that marks its emphasis with `*…*` (only catalogue sentences that ask for it, never data alone):
 * the marked part is bold in every language mode.
 */
export function sayRich(lang: UiLang, t: T): Safe {
  if (lang === "vi") return raw(strong(escapeHtml(t.vi)));
  if (lang === "en") return raw(strong(escapeHtml(t.en)));
  if (t.vi === t.en) return raw(strong(escapeHtml(t.vi)));
  return raw(`${strong(escapeHtml(t.vi))}<span class="en" lang="en">${strong(escapeHtml(t.en))}</span>`);
}

/** Where a catalogue sentence puts its bold value (`sayWith`); never part of what people read. */
export const VALUE = "\u0000";

/**
 * A catalogue sentence with one value in bold: the sentence marks the place with `VALUE`, the value (data, escaped like
 * everything else) is put there inside `<strong>`. Nothing in the data is parsed, so a `*` or a line break in it is
 * just text.
 */
export function sayWith(lang: UiLang, t: T, value: T): Safe {
  const one = (s: string, v: string): string => s.split(VALUE).map(escapeHtml).join(`<strong>${escapeHtml(v)}</strong>`);
  if (lang === "vi") return raw(one(t.vi, value.vi));
  if (lang === "en") return raw(one(t.en, value.en));
  if (t.vi === t.en && value.vi === value.en) return raw(one(t.vi, value.vi));
  return raw(`${one(t.vi, value.vi)}<span class="en" lang="en">${one(t.en, value.en)}</span>`);
}

/** The two texts as one sentence each ("Việc cần làm: …" / "What to do: …"), so a label stays with its sentence. */
export const join = (a: T, b: T): T => ({ vi: `${a.vi} ${b.vi}`, en: `${a.en} ${b.en}` });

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

/** A text whose values depend on the language too (a time that may read "không rõ" / "unknown"): each side built in its own language. */
export const perLang = (f: (lang: "vi" | "en") => T): T => ({ vi: f("vi").vi, en: f("en").en });
