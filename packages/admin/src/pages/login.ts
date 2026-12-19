import { html, type Safe } from "../html.js";
import { say, type T, type UiLang } from "../i18n.js";
import { hiddenCsrf } from "../layout.js";
import { LOGIN } from "../strings.js";

export const LOGIN_PATH = "/dang-nhap";
export const FORGOT_PATH = "/quen-mat-khau";
export const LOGOUT_PATH = "/dang-xuat";

/** Where to go after signing in: a plain path of this server, never another site (`//x`, `/\x`) or a query trick. */
export function safeNext(next: string | null | undefined): string {
  const n = next ?? "/";
  return /^\/(?![/\\])[A-Za-z0-9\-/#]*$/.test(n) && n !== LOGIN_PATH && n !== FORGOT_PATH ? n : "/";
}

export function loginBody(o: { lang: UiLang; csrf: string; next: string; hasPassword: boolean; error?: T }): Safe {
  const t = (x: T): Safe => say(o.lang, x);
  const err = o.error ? html`<div class="flash error" role="alert">${t(o.error)}</div>` : "";
  const form = o.hasPassword
    ? html`<form method="post" action="${LOGIN_PATH}">${hiddenCsrf(o.csrf)}<input type="hidden" name="next" value="${o.next}">
<label for="password">${t(LOGIN.password)}</label><input id="password" type="password" name="password" autocomplete="current-password" autofocus required>
<div class="row"><button type="submit">${t(LOGIN.submit)}</button></div></form>`
    : html`<div class="light warn"><span class="mark">⚠</span><div>${t(LOGIN.noPassword)}</div></div>`;
  return html`<section class="panel"><h2>${t(LOGIN.heading)}</h2>${err}${form}
<p><a href="${FORGOT_PATH}">${t(LOGIN.forgotLink)}</a></p></section>`;
}

export function forgotBody(o: { lang: UiLang; csrf: string; error?: T }): Safe {
  const t = (x: T): Safe => say(o.lang, x);
  const err = o.error ? html`<div class="flash error" role="alert">${t(o.error)}</div>` : "";
  return html`<section class="panel"><h2>${t(LOGIN.forgotTitle)}</h2>${err}
<p>${t(LOGIN.forgotIntro)}</p>
<form method="post" action="${FORGOT_PATH}">${hiddenCsrf(o.csrf)}
<label for="code">${t(LOGIN.code)}</label><input id="code" type="text" name="code" autocomplete="one-time-code" spellcheck="false" required>
<label for="pw1">${t(LOGIN.newPassword)}</label><input id="pw1" type="password" name="password" autocomplete="new-password" required>
<label for="pw2">${t(LOGIN.again)}</label><input id="pw2" type="password" name="again" autocomplete="new-password" required>
<div class="row"><button type="submit">${t(LOGIN.resetSubmit)}</button></div></form>
<p><a href="${LOGIN_PATH}">${t(LOGIN.backToLogin)}</a></p></section>`;
}

/** The reset page seen from anywhere but the bot's own machine. */
export function onlyHereBody(o: { lang: UiLang }): Safe {
  const t = (x: T): Safe => say(o.lang, x);
  return html`<section class="panel"><h2>${t(LOGIN.forgotTitle)}</h2>
<div class="light warn"><span class="mark">⚠</span><div>${t(LOGIN.onlyHere)}</div></div>
<p><a href="${LOGIN_PATH}">${t(LOGIN.backToLogin)}</a></p></section>`;
}

/** The problem with a new password, as words for the page. */
export const PASSWORD_PROBLEM: Record<"short" | "long" | "mismatch", T> = { short: LOGIN.short, long: LOGIN.long, mismatch: LOGIN.mismatch };
