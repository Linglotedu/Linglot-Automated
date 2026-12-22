import { html, raw, Safe } from "./html.js";
import { LANG_PATH, plain, say, type T, type UiLang } from "./i18n.js";
import { LAYOUT, LOGIN, TIME } from "./strings.js";

export const NAV: { path: string; label: T }[] = [
  { path: "/", label: LAYOUT.nav.status },
  { path: "/zalo", label: LAYOUT.nav.zalo },
  { path: "/tinh-nang", label: LAYOUT.nav.features },
  { path: "/sach", label: LAYOUT.nav.books },
  { path: "/so-tay", label: LAYOUT.nav.notebook },
  { path: "/cai-dat", label: LAYOUT.nav.settings },
  { path: "/bao-tri", label: LAYOUT.nav.maintenance },
];

/**
 * One shared stylesheet. Calm and quiet: a pale page with white panels, one navy for actions, colour only where it
 * means something (green ok, amber look, red act). 17 px base, readable at 125 % on a 1366x768 laptop and on a phone.
 * The English line of Song ngữ is smaller and grey and never competes with the Vietnamese.
 */
export const CSS = `
:root { color-scheme: light; --ink: #1c2630; --muted: #5b6673; --line: #dde3ea; --paper: #f3f5f8; --panel: #fff; --brand: #0b3d6b; --brand-hi: #134f86;
  --ok: #1f6b3d; --ok-bg: #e9f5ed; --warn: #8a5300; --warn-bg: #fdf3dd; --bad: #a3161a; --bad-bg: #fbeaea; --off: #5b6673; --off-bg: #eef1f4; --radius: 10px; }
* { box-sizing: border-box; }
body { margin: 0; font: 17px/1.55 "Segoe UI", system-ui, Arial, sans-serif; color: var(--ink); background: var(--paper); }
header { background: var(--brand); color: #fff; padding: 10px 20px 0; }
header .top { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px 16px; max-width: 1000px; margin: 0 auto; }
header form.logout button { min-height: 32px; padding: 4px 12px; font-size: 0.85rem; }
header h1 { margin: 0; font-size: 1.05rem; font-weight: 600; letter-spacing: 0.01em; }
header h1 .en { display: inline; margin-left: 8px; font-size: 0.85em; }
nav { display: flex; flex-wrap: wrap; gap: 2px; }
header > nav { max-width: 1000px; margin: 8px auto 0; }
header > nav a { display: inline-block; padding: 8px 14px 9px; min-height: 44px; color: #fff; text-decoration: none; font-weight: 600; border-radius: 8px 8px 0 0; line-height: 1.25; }
header > nav a:hover { background: var(--brand-hi); }
header > nav a[aria-current="page"] { background: var(--paper); color: var(--brand); }
header > nav a .en { font-size: 0.78em; }
nav.lang { gap: 0; align-items: center; font-size: 0.8rem; color: #8fb0cf; }
nav.lang a { color: #dbe7f3; text-decoration: none; padding: 4px 10px; min-height: 32px; line-height: 24px; border-radius: 999px; font-weight: 600; }
nav.lang a[aria-current="true"] { background: #fff; color: var(--brand); }
.en { display: block; font-size: 0.84em; font-weight: 400; color: var(--muted); line-height: 1.4; }
header .en, nav a .en, button .en, .button .en { color: inherit; opacity: 0.78; }
main { max-width: 1000px; margin: 0 auto; padding: 20px 20px 64px; }
main img { max-width: 100%; height: auto; }
h2 { font-size: 1.3rem; line-height: 1.3; margin: 28px 0 10px; }
h2 .en { font-size: 0.7em; margin-top: 2px; }
main > h2:first-child, main > .flash + h2, .page-head h2 { margin-top: 4px; }
h3 { font-size: 1.05rem; margin: 18px 0 6px; }
h3 .en { font-size: 0.8em; }
p { margin: 8px 0; }
a { color: #0a4f9c; }
small { font-size: 0.85em; color: var(--muted); }
.flash { padding: 12px 16px; border-left: 5px solid var(--ok); background: var(--ok-bg); border-radius: var(--radius); margin: 0 0 16px; font-weight: 600; }
.flash.error { border-left-color: var(--bad); background: var(--bad-bg); }
.panel, .card { background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); padding: 14px 18px; margin: 12px 0; }
.panel > h2:first-child, .panel > h3:first-child { margin-top: 2px; }
.light { display: flex; gap: 12px; align-items: flex-start; padding: 12px 16px; margin: 10px 0; background: var(--off-bg); border-left: 5px solid var(--off); border-radius: var(--radius); }
.light .mark { font-weight: 700; font-family: "Segoe UI Symbol", "Segoe UI", sans-serif; flex: 0 0 1.6em; height: 1.6em; line-height: 1.6em; text-align: center; border-radius: 50%; color: #fff; background: var(--off); font-size: 0.9em; margin-top: 1px; }
.light.ok { border-left-color: var(--ok); background: var(--ok-bg); }
.light.ok .mark { background: var(--ok); }
.light.warn { border-left-color: var(--warn); background: var(--warn-bg); }
.light.warn .mark { background: var(--warn); }
.light.bad { border-left-color: var(--bad); background: var(--bad-bg); }
.light.bad .mark { background: var(--bad); }
.light > div { flex: 1; min-width: 0; }
.light strong { display: block; }
.fix { margin-top: 6px; }
.lights { list-style: none; padding: 0; margin: 0; }
.headline { display: flex; gap: 16px; align-items: center; padding: 18px 20px; border-radius: 14px; background: var(--panel); border: 1px solid var(--line); margin: 4px 0 18px; }
.headline .dot { flex: 0 0 52px; height: 52px; border-radius: 50%; display: grid; place-items: center; color: #fff; font-size: 1.6rem; font-weight: 700; }
.headline.ok .dot { background: var(--ok); }
.headline.warn .dot { background: var(--warn); }
.headline.bad .dot { background: var(--bad); }
.headline p { margin: 0; font-size: 1.3rem; font-weight: 600; line-height: 1.3; }
.headline p .en { font-size: 0.68em; font-weight: 400; }
.headline .when { display: block; margin-top: 6px; font-size: 0.85rem; color: var(--muted); font-weight: 400; }
.headline p .when .en { font-size: 0.95em; }
.attention .light { padding: 14px 18px; }
.attention .light strong { font-size: 1.05rem; }
.attention .act { margin-top: 10px; }
.waiting { padding-left: 38px; }
.waiting li + li { margin-top: 6px; }
.healthy { list-style: none; padding: 4px 0; margin: 0; background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); }
.healthy .light { background: none; border: 0; border-radius: 0; margin: 0; padding: 9px 16px; gap: 10px; align-items: baseline; font-size: 0.95rem; }
.healthy .light + .light { border-top: 1px solid var(--line); }
.healthy .light .mark { flex-basis: 1.4em; height: 1.4em; line-height: 1.4em; font-size: 0.75em; }
.healthy .light.off .mark { background: #aab3bd; }
.healthy .light > div { display: flex; flex-wrap: wrap; gap: 2px 14px; align-items: baseline; }
.healthy .light strong { display: inline-block; font-weight: 600; }
.healthy .light .detail { color: var(--muted); }
table { border-collapse: collapse; width: 100%; margin: 8px 0; background: var(--panel); }
th, td { border-bottom: 1px solid var(--line); padding: 8px 10px; text-align: left; vertical-align: top; }
th { font-size: 0.9rem; color: var(--muted); font-weight: 600; border-bottom-width: 2px; }
.scroll { overflow-x: auto; }
button, .button { font: inherit; font-weight: 600; min-height: 44px; padding: 8px 18px; border: 2px solid var(--brand); background: var(--brand); color: #fff; border-radius: 8px; cursor: pointer; text-decoration: none; display: inline-block; line-height: 1.25; text-align: center; }
button:hover, .button:hover { background: var(--brand-hi); border-color: var(--brand-hi); }
button.secondary, .button.secondary { background: var(--panel); color: var(--brand); }
button.secondary:hover, .button.secondary:hover { background: #e9f0f7; }
button.danger { background: var(--bad); border-color: var(--bad); }
button:disabled { opacity: 0.5; cursor: not-allowed; }
button.small { min-height: 38px; padding: 4px 14px; font-size: 0.92rem; }
input[type=text], input[type=password], input[type=date], input[type=number], input[type=time], select, textarea { font: inherit; padding: 7px 10px; border: 1px solid #9aa6b2; border-radius: 8px; min-height: 44px; max-width: 100%; background: #fff; color: var(--ink); }
input:focus, select:focus, textarea:focus { border-color: var(--brand); }
textarea { width: 100%; min-height: 80px; }
label { display: block; font-weight: 600; margin: 10px 0 4px; }
.row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin: 8px 0; }
.muted { color: var(--muted); }
.note { color: var(--muted); font-size: 0.92rem; }
img.qr { width: 320px; height: 320px; max-width: 100%; image-rendering: pixelated; border: 1px solid var(--ink); background: #fff; }
details { margin: 10px 0; }
details > summary { cursor: pointer; font-weight: 600; min-height: 40px; padding: 8px 0 8px 1.5em; list-style: none; position: relative; }
details > summary::-webkit-details-marker { display: none; }
details > summary::before { content: "▸"; position: absolute; left: 0.2em; color: var(--brand); }
details[open] > summary::before { content: "▾"; }
details.fold { background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); padding: 2px 18px; }
details.fold[open] { padding-bottom: 14px; }
details.fold > summary { padding: 12px 0 12px 1.5em; }
code { background: var(--off-bg); padding: 1px 5px; border-radius: 4px; font-size: 0.88em; }
.subnav { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 8px; padding: 0; list-style: none; }
.subnav a { display: inline-block; padding: 8px 16px; min-height: 44px; border-radius: 999px; background: var(--panel); border: 1px solid var(--line); text-decoration: none; color: var(--brand); font-weight: 600; line-height: 1.25; }
.subnav a:hover { border-color: var(--brand); }
.subnav a .en { color: var(--muted); }
section.part { scroll-margin-top: 12px; }
.keys { list-style: none; padding: 0; margin: 0; background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); }
.keys > li { padding: 14px 18px; }
.keys > li + li { border-top: 1px solid var(--line); }
.key form { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr); gap: 6px 18px; align-items: center; }
.key .name strong { display: block; }
.key .name .pill { margin-right: 8px; }
.key .name .meta { font-size: 0.85rem; color: var(--muted); }
.key .entry { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.key .entry input[type=password], .key .entry textarea { flex: 1 1 14em; }
.key .entry label { margin: 0; font-weight: 400; }
.pill { display: inline-block; font-size: 0.85rem; font-weight: 600; padding: 1px 10px; border-radius: 999px; background: var(--off-bg); color: var(--off); }
.pill .en { display: inline; margin-left: 6px; font-size: 1em; color: inherit; opacity: 0.8; }
.pill.ok { background: var(--ok-bg); color: var(--ok); }
.pill.bad { background: var(--bad-bg); color: var(--bad); }
.pill.warn { background: var(--warn-bg); color: var(--warn); }
.state { display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: baseline; margin: 8px 0; }
.state .label { font-weight: 600; }
.person small { margin-left: 6px; }
:focus-visible { outline: 3px solid #f5a300; outline-offset: 2px; }
@media (max-width: 700px) {
  body { font-size: 16px; }
  header { padding: 8px 12px 0; }
  main { padding: 14px 12px 48px; }
  header > nav a { padding: 8px 10px; }
  .key form { grid-template-columns: 1fr; }
  .headline { padding: 14px; }
  .headline .dot { flex-basis: 40px; height: 40px; font-size: 1.2rem; }
  .headline p { font-size: 1.1rem; }
  th, td { padding: 6px; }
}
@media (prefers-reduced-motion: reduce) { * { scroll-behavior: auto !important; } }
`;

type PageOptions = {
  title: T;
  path: string;
  body: Safe;
  flash?: { text: T; error?: boolean }[];
  refresh?: boolean;
  lang: UiLang;
  /** The sign-in pages: no menu and no language switch (both need a signed-in browser). */
  bare?: boolean;
  /** Shows "Đăng xuất" in the header (a browser signed in with the password); the form carries this CSRF value. */
  logoutCsrf?: string;
};

/**
 * The menu page a path belongs to (the longest menu prefix: `/bao-tri/cap-nhat` → `/bao-tri`), else `/`. The language
 * switch goes back there; nothing outside the menu can be a target.
 */
export function menuPathOf(path: string): string {
  const hit = NAV.filter((n) => n.path !== "/" && (path === n.path || path.startsWith(`${n.path}/`))).sort((a, b) => b.path.length - a.path.length)[0];
  return hit?.path ?? "/";
}

/** The three positions of the language switch, each named in its own words; the default is Song ngữ. */
const SWITCH: { lang: UiLang; label: T; hint?: T }[] = [
  { lang: "vi", label: LAYOUT.switchVi },
  { lang: "en", label: LAYOUT.switchEn },
  { lang: "both", label: LAYOUT.switchBoth, hint: LAYOUT.switchBothHint },
];

export function renderPage(o: PageOptions): string {
  const t = (x: T): Safe => say(o.lang, x);
  const nav = NAV.map((n) => html`<a href="${n.path}"${n.path === o.path ? raw(' aria-current="page"') : ""}>${t(n.label)}</a>`);
  const back = encodeURIComponent(menuPathOf(o.path));
  const langs = SWITCH.map((s, i) => html`${i > 0 ? " · " : ""}<a href="${LANG_PATH}?l=${s.lang}&amp;back=${raw(back)}"${s.lang === o.lang ? raw(' aria-current="true"') : ""}${s.hint ? html` title="${plain(o.lang, s.hint)}"` : ""}>${s.label.vi}</a>`);
  const flash = (o.flash ?? []).map((f) => html`<div class="flash${f.error ? " error" : ""}" role="status">${t(f.text)}</div>`);
  return html`<!doctype html>
<html lang="${o.lang === "en" ? "en" : "vi"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${plain(o.lang, o.title)} – ${plain(o.lang, LAYOUT.title)}</title>
<link rel="stylesheet" href="/static/admin.css">
</head>
<body${o.refresh ? raw(' data-refresh="5"') : ""}>
<header><div class="top"><h1>${t(LAYOUT.title)}</h1>${o.bare ? "" : html`<nav class="lang" aria-label="${plain(o.lang, LAYOUT.language)}">${langs}</nav>`}${o.logoutCsrf ? html`<form method="post" action="/dang-xuat" class="logout">${hiddenCsrf(o.logoutCsrf)}<button type="submit" class="secondary">${t(LOGIN.logout)}</button></form>` : ""}</div>${o.bare ? "" : html`<nav aria-label="${plain(o.lang, LAYOUT.mainMenu)}">${nav}</nav>`}</header>
<main>
${flash}
${o.body}
</main>
<script src="/static/admin.js"></script>
</body>
</html>`.value;
}

/**
 * The only script: reloads the page every few seconds while a page asks for it (the Zalo QR), and sends the chosen
 * machine-move file as the raw request body (a plain form cannot stream a large file to this server). Its words come
 * from the form's data attributes (the catalogue, in the page's language).
 */
export const APP_JS = `(function () {
  var s = document.body.getAttribute("data-refresh");
  if (s) { setTimeout(function () { location.reload(); }, Number(s) * 1000); }
  document.querySelectorAll("form[data-once]").forEach(function (o) {
    o.addEventListener("submit", function () {
      var b = o.querySelector("button[type=submit]");
      if (b) { b.disabled = true; var w = document.createElement("p"); w.className = "muted"; w.setAttribute("role", "status"); w.textContent = o.getAttribute("data-working"); b.parentNode.appendChild(w); }
    });
  });
  document.querySelectorAll("button[data-copy]").forEach(function (b) {
    b.addEventListener("click", function () {
      var a = document.getElementById(b.getAttribute("data-copy"));
      a.select();
      if (navigator.clipboard) { navigator.clipboard.writeText(a.value).catch(function () { document.execCommand("copy"); }); } else { document.execCommand("copy"); }
    });
  });
  var f = document.querySelector("form[data-upload]");
  if (!f) return;
  f.addEventListener("submit", function (e) {
    e.preventDefault();
    var input = f.querySelector("input[type=file]");
    var say = f.querySelector("[data-status]");
    var button = f.querySelector("button");
    var file = input && input.files && input.files[0];
    if (!file) { say.textContent = f.getAttribute("data-no-file"); return; }
    button.disabled = true;
    say.textContent = f.getAttribute("data-uploading");
    var said = new URLSearchParams();
    f.querySelectorAll("input[name]").forEach(function (i) { if (i.name !== "_csrf" && i.type !== "file" && (i.type !== "checkbox" || i.checked)) { said.append(i.name, i.value); } });
    fetch(f.getAttribute("action") + (said.toString() ? "?" + said.toString() : ""), { method: "POST", headers: { "content-type": "application/octet-stream", "x-csrf": f.querySelector("input[name=_csrf]").value }, body: file })
      .then(function (r) { return r.text().then(function (t) { if (!r.ok) { throw new Error(t); } location.href = f.getAttribute("data-done") || "/bao-tri#khoi-phuc"; }); })
      .catch(function (err) { button.disabled = false; say.textContent = (err && err.message) || f.getAttribute("data-failed"); });
  });
})();
`;

export const hiddenCsrf = (csrf: string): Safe => html`<input type="hidden" name="_csrf" value="${csrf}">`;

const VN = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", year: "numeric", hourCycle: "h23" });

/** `14:05 18/12/2026` in Vietnam time (the same in both languages); a missing or unreadable time in words. */
export function formatVn(d: Date | string | undefined, lang: UiLang): string {
  if (d === undefined) return plain(lang, TIME.none);
  const date = typeof d === "string" ? new Date(d) : d;
  if (Number.isNaN(date.getTime())) return plain(lang, TIME.unknown);
  const p = Object.fromEntries(VN.formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.hour}:${p.minute} ${p.day}/${p.month}/${p.year}`;
}

/** "3 giờ trước" / "3 hours ago" (plain text, in `lang`). */
export function ago(from: Date, now: Date, lang: UiLang): string {
  const ms = Math.max(0, now.getTime() - from.getTime());
  const h = 3_600_000;
  if (ms >= 24 * h) return plain(lang, TIME.daysAgo(Math.floor(ms / (24 * h))));
  if (ms >= h) return plain(lang, TIME.hoursAgo(Math.floor(ms / h)));
  return plain(lang, TIME.minutesAgo(Math.max(1, Math.round(ms / 60_000))));
}
