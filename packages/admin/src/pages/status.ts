import type { Page } from "../ctx.js";
import { html } from "../html.js";
import { statusLights, type LightLevel } from "../status-model.js";

const KIND_VI: Record<string, string> = { main: "nhóm lớp chính", private: "nhóm riêng của học viên", control: "nhóm điều khiển", staff: "nhóm nhân viên", one_to_one: "tin nhắn riêng", test: "nhóm thử nghiệm", unknown: "chưa rõ loại" };
const MARK: Record<LightLevel, string> = { ok: "✔", warn: "⚠", bad: "✖", off: "–" };
const WORD: Record<LightLevel, string> = { ok: "Tốt", warn: "Chú ý", bad: "Lỗi", off: "" };

const status: Page = {
  titleVi: "Trạng thái",
  async get(ctx) {
    const lights = await statusLights(ctx);
    const bad = lights.filter((l) => l.level === "bad").length;
    const warn = lights.filter((l) => l.level === "warn").length;
    const summary = bad > 0 ? `Có ${bad} việc cần xử lý.` : warn > 0 ? `Mọi thứ chạy, có ${warn} điều cần chú ý.` : "Mọi thứ đang chạy tốt.";
    const unconfirmed = ctx.deps.bot.services.directory.unconfirmed();
    return {
      body: html`<h2>Trạng thái</h2>
<p><strong>${summary}</strong></p>
<ul class="lights">
${lights.map((l) => html`<li class="light ${l.level}">
<span class="mark" aria-label="${WORD[l.level]}">${MARK[l.level]}</span>
<div><strong>${l.titleVi}</strong>${l.detailVi}${l.fixVi ? html`<div class="fix">Việc cần làm: ${l.fixVi}${l.fixPath ? html` <a href="${l.fixPath}">Mở</a>` : ""}</div>` : ""}</div>
</li>`)}
</ul>
${unconfirmed.length === 0 ? html`<h2>Nhóm cần xác nhận</h2><p>Không có nhóm nào chờ xác nhận.</p>` : html`<h2>Nhóm cần xác nhận (${unconfirmed.length})</h2>
<p>Bot đoán loại và lớp của các nhóm này nhưng chưa có ai xác nhận. Chúng sẽ được hỏi trong nhóm điều khiển.</p>
<table><tr><th>Nhóm</th><th>Bot đoán là</th></tr>
${unconfirmed.map((g) => html`<tr><td>${g.name}</td><td>${KIND_VI[g.kind] ?? g.kind}${g.classId ? html`, lớp ${g.classId}` : ""}${g.subjectId ? html`, học viên ${g.subjectId}` : ""}</td></tr>`)}</table>`}`,
    };
  },
};
export const statusRoutes: Record<string, Page> = { "/": status };
