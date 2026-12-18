import type { Page } from "../ctx.js";
import { html } from "../html.js";
import { statusLights, type LightLevel } from "../status-model.js";

const MARK: Record<LightLevel, string> = { ok: "✔", warn: "⚠", bad: "✖", off: "–" };
const WORD: Record<LightLevel, string> = { ok: "Tốt", warn: "Chú ý", bad: "Lỗi", off: "" };

const status: Page = {
  titleVi: "Trạng thái",
  async get(ctx) {
    const lights = await statusLights(ctx);
    const bad = lights.filter((l) => l.level === "bad").length;
    const warn = lights.filter((l) => l.level === "warn").length;
    const summary = bad > 0 ? `Có ${bad} việc cần xử lý.` : warn > 0 ? `Mọi thứ chạy, có ${warn} điều cần chú ý.` : "Mọi thứ đang chạy tốt.";
    return {
      body: html`<h2>Trạng thái</h2>
<p><strong>${summary}</strong></p>
<ul class="lights">
${lights.map((l) => html`<li class="light ${l.level}">
<span class="mark" aria-label="${WORD[l.level]}">${MARK[l.level]}</span>
<div><strong>${l.titleVi}</strong>${l.detailVi}${l.fixVi ? html`<div class="fix">Việc cần làm: ${l.fixVi}${l.fixPath ? html` <a href="${l.fixPath}">Mở</a>` : ""}</div>` : ""}</div>
</li>`)}
</ul>`,
    };
  },
};
export const statusRoutes: Record<string, Page> = { "/": status };
