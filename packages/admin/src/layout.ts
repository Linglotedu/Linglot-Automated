import { html, raw, Safe } from "./html.js";

export const TITLE_VI = "Bảng điều khiển Linglot";

export const NAV: { path: string; labelVi: string }[] = [
  { path: "/", labelVi: "Trạng thái" },
  { path: "/zalo", labelVi: "Zalo" },
  { path: "/tinh-nang", labelVi: "Tính năng" },
  { path: "/cai-dat", labelVi: "Cài đặt" },
  { path: "/bao-tri", labelVi: "Bảo trì" },
];

/** One shared stylesheet: 18 px base, high contrast, readable at 125 % scaling on a 1366x768 screen. */
export const CSS = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0; font: 18px/1.5 "Segoe UI", Arial, sans-serif; color: #111; background: #fff; }
header { background: #0b3d6b; color: #fff; padding: 8px 16px; }
header h1 { margin: 0 0 6px; font-size: 1.15rem; }
nav { display: flex; flex-wrap: wrap; gap: 6px; }
nav a { display: inline-block; padding: 8px 14px; min-height: 44px; line-height: 28px; color: #fff; background: #1f5f9e; border-radius: 6px; text-decoration: none; font-weight: 600; }
nav a[aria-current="page"] { background: #fff; color: #0b3d6b; }
main { max-width: 960px; margin: 0 auto; padding: 12px 16px 48px; }
h2 { font-size: 1.35rem; margin: 20px 0 8px; }
h3 { font-size: 1.1rem; margin: 14px 0 6px; }
a { color: #0a4f9c; }
.flash { padding: 10px 14px; border: 2px solid #0b6b2d; background: #e6f6ea; border-radius: 6px; margin: 12px 0; font-weight: 600; }
.flash.error { border-color: #a40000; background: #fdeaea; }
.lights { list-style: none; padding: 0; margin: 0; }
.light { display: flex; gap: 12px; align-items: flex-start; padding: 10px 12px; margin: 8px 0; border: 2px solid #888; border-radius: 8px; }
.light .mark { font-weight: 700; min-width: 2.2em; text-align: center; }
.light.ok { border-color: #0b6b2d; background: #eef9f1; }
.light.warn { border-color: #8a5a00; background: #fff6df; }
.light.bad { border-color: #a40000; background: #fdeaea; }
.light.off { border-color: #666; background: #f1f1f1; }
.light strong { display: block; }
.fix { margin-top: 2px; }
table { border-collapse: collapse; width: 100%; margin: 8px 0; }
th, td { border: 1px solid #555; padding: 6px 8px; text-align: left; vertical-align: top; }
th { background: #e8eef5; }
button, .button { font: inherit; min-height: 44px; padding: 6px 16px; border: 2px solid #0b3d6b; background: #0b3d6b; color: #fff; border-radius: 6px; cursor: pointer; text-decoration: none; display: inline-block; }
button.secondary { background: #fff; color: #0b3d6b; }
button.danger { background: #a40000; border-color: #a40000; }
input[type=text], input[type=password], input[type=date], select, textarea { font: inherit; padding: 6px 8px; border: 2px solid #555; border-radius: 6px; min-height: 40px; max-width: 100%; }
textarea { width: 100%; min-height: 80px; }
label { display: block; font-weight: 600; margin: 8px 0 2px; }
.row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin: 6px 0; }
.card { border: 2px solid #555; border-radius: 8px; padding: 10px 14px; margin: 12px 0; }
.muted { color: #333; }
img.qr { width: 320px; height: 320px; image-rendering: pixelated; border: 2px solid #111; background: #fff; }
details summary { cursor: pointer; font-weight: 600; min-height: 32px; }
code { background: #eee; padding: 0 4px; }
:focus-visible { outline: 3px solid #f5a300; outline-offset: 2px; }
`;

export type PageOptions = { titleVi: string; path: string; body: Safe; flash?: { textVi: string; error?: boolean }[]; refresh?: boolean };

export function renderPage(o: PageOptions): string {
  const nav = NAV.map((n) => html`<a href="${n.path}"${n.path === o.path ? raw(' aria-current="page"') : ""}>${n.labelVi}</a>`);
  const flash = (o.flash ?? []).map((f) => html`<div class="flash${f.error ? " error" : ""}" role="status">${f.textVi}</div>`);
  return html`<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${o.titleVi} – ${TITLE_VI}</title>
<link rel="stylesheet" href="/static/admin.css">
</head>
<body${o.refresh ? raw(' data-refresh="5"') : ""}>
<header><h1>${TITLE_VI}</h1><nav aria-label="Menu chính">${nav}</nav></header>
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
 * machine-move file as the raw request body (a plain form cannot stream a large file to this server).
 */
export const APP_JS = `(function () {
  var s = document.body.getAttribute("data-refresh");
  if (s) { setTimeout(function () { location.reload(); }, Number(s) * 1000); }
  var f = document.querySelector("form[data-upload]");
  if (!f) return;
  f.addEventListener("submit", function (e) {
    e.preventDefault();
    var input = f.querySelector("input[type=file]");
    var say = f.querySelector("[data-status]");
    var button = f.querySelector("button");
    var file = input && input.files && input.files[0];
    if (!file) { say.textContent = "Chưa chọn tệp."; return; }
    button.disabled = true;
    say.textContent = "Đang tải lên, đừng đóng trang…";
    fetch(f.getAttribute("action"), { method: "POST", headers: { "content-type": "application/octet-stream", "x-csrf": f.querySelector("input[name=_csrf]").value }, body: file })
      .then(function (r) { return r.text().then(function (t) { if (!r.ok) { throw new Error(t); } location.href = "/bao-tri#khoi-phuc"; }); })
      .catch(function (err) { button.disabled = false; say.textContent = (err && err.message) || "Tải lên không thành công."; });
  });
})();
`;

export const hiddenCsrf = (csrf: string): Safe => html`<input type="hidden" name="_csrf" value="${csrf}">`;

const VN = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", year: "numeric", hourCycle: "h23" });

/** `14:05 18/12/2026` in Vietnam time. */
export function formatVn(d: Date | string | undefined): string {
  if (d === undefined) return "chưa có";
  const date = typeof d === "string" ? new Date(d) : d;
  if (Number.isNaN(date.getTime())) return "không rõ";
  const p = Object.fromEntries(VN.formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.hour}:${p.minute} ${p.day}/${p.month}/${p.year}`;
}

export function ago(from: Date, now: Date): string {
  const ms = Math.max(0, now.getTime() - from.getTime());
  const h = 3_600_000;
  if (ms >= 24 * h) return `${Math.floor(ms / (24 * h))} ngày trước`;
  if (ms >= h) return `${Math.floor(ms / h)} giờ trước`;
  return `${Math.max(1, Math.round(ms / 60_000))} phút trước`;
}
