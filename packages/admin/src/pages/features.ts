import { ModeError, MODE_ORDER, type Mode } from "@linglot/core";
import { msgOf, type Page, type PageCtx } from "../ctx.js";
import { html, type Safe } from "../html.js";
import { formatVn, hiddenCsrf } from "../layout.js";

export const MODE_VI: Record<Mode, string> = { off: "tắt", shadow: "nháp", confirm: "cần duyệt", auto: "tự động" };
const MODE_HELP: Record<Mode, string> = {
  off: "Không làm gì cả.",
  shadow: "Chỉ soạn nháp để mình xem, không gửi gì lên Zalo.",
  confirm: "Soạn xong, hỏi ban quản lý duyệt rồi mới gửi.",
  auto: "Tự làm và tự gửi, không hỏi lại.",
};

const KNOWN: Record<string, { titleVi: string; descriptionVi: string }> = {
  "group-registry": { titleVi: "Sổ nhóm", descriptionVi: "Nhận biết các nhóm Zalo (lớp, phụ huynh, nội bộ) và nhờ người xác nhận khi chưa chắc." },
  "control-room": { titleVi: "Phòng điều khiển", descriptionVi: "Nhận lệnh trong nhóm điều khiển, ví dụ gửi thông báo tới các nhóm sau khi được duyệt." },
  "core-maintenance": { titleVi: "Bảo trì tự động", descriptionVi: "Dọn dữ liệu cũ, sao lưu hằng đêm, kiểm tra đồng hồ máy và khoá bí mật." },
};

const PREVIEW_CHARS = 160;
const MAX_DRAFTS = 5;

function infoOf(ctx: PageCtx, id: string): { titleVi: string; descriptionVi?: string } {
  return ctx.deps.featureInfo?.(id) ?? KNOWN[id] ?? { titleVi: id };
}

function draftsOf(ctx: PageCtx, feature: string): Safe {
  const { drafts, directory } = ctx.deps.bot.services;
  const all = drafts.list({ feature });
  if (all.length === 0) return html`<p class="muted">Chưa có bản nháp nào.</p>`;
  const latest = all.slice(-MAX_DRAFTS).reverse();
  return html`<details><summary>${all.length} bản nháp (hiện ${latest.length} mới nhất)</summary>
<table><tr><th>Lúc</th><th>Nhóm</th><th>Nội dung nháp</th></tr>
${latest.map((d) => {
    const text = d.message.text ?? "(chỉ có ảnh hoặc tệp)";
    return html`<tr><td>${formatVn(d.createdAt)}</td><td>${directory.group(d.threadId)?.name ?? d.threadId}</td><td>${text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS)}…` : text}</td></tr>`;
  })}
</table></details>`;
}

function modeForm(ctx: PageCtx, feature: string, current: Mode, max: Mode): Safe {
  const maxRank = MODE_ORDER.indexOf(max);
  return html`<form method="post" action="/tinh-nang/doi-che-do">
${hiddenCsrf(ctx.csrf)}<input type="hidden" name="feature" value="${feature}">
<div class="row">
${MODE_ORDER.map((m) => {
    const allowed = MODE_ORDER.indexOf(m) <= maxRank;
    return html`<button type="submit" name="mode" value="${m}"${m === current || !allowed ? " disabled" : ""} class="${m === current ? "" : "secondary"}" title="${MODE_HELP[m]}">${MODE_VI[m]}${m === current ? " (đang dùng)" : ""}</button>`;
  })}
</div></form>`;
}

const list: Page = {
  titleVi: "Tính năng",
  get(ctx) {
    const modes = ctx.deps.bot.services.modes.list();
    return {
      body: html`<h2>Tính năng</h2>
<p>Mỗi tính năng có bốn mức: <strong>tắt</strong> (không làm gì), <strong>nháp</strong> (chỉ soạn nháp, không gửi), <strong>cần duyệt</strong> (hỏi ban quản lý trước khi gửi) và <strong>tự động</strong> (tự gửi). Nên đi lần lượt từ nháp lên.</p>
${modes.map((f) => {
    const info = infoOf(ctx, f.feature);
    return html`<section class="card" aria-label="${info.titleVi}">
<h3>${info.titleVi} <small>(${f.feature})</small></h3>
${info.descriptionVi ? html`<p>${info.descriptionVi}</p>` : ""}
<p>Mức hiện tại: <strong>${MODE_VI[f.mode]}</strong> — ${MODE_HELP[f.mode]}</p>
${modeForm(ctx, f.feature, f.mode, f.maxMode)}
${f.maxMode !== "auto" ? html`<p class="muted">Tính năng này không được vượt quá mức “${MODE_VI[f.maxMode]}”.</p>` : ""}
${draftsOf(ctx, f.feature)}
</section>`;
  })}`,
    };
  },

};

const change: Page = {
  titleVi: "Tính năng",
  post(ctx) {
    const feature = ctx.form.get("feature") ?? "";
    const mode = ctx.form.get("mode") ?? "";
    const known = ctx.deps.bot.services.modes.list().find((f) => f.feature === feature);
    if (!known || !(MODE_ORDER as readonly string[]).includes(mode)) {
      ctx.flash("Yêu cầu không hợp lệ.", true);
      return { redirect: "/tinh-nang" };
    }
    const target = mode as Mode;
    const title = infoOf(ctx, feature).titleVi;
    if (target === "auto" && ctx.form.get("confirm") !== "yes") {
      return {
        titleVi: "Xác nhận chuyển sang tự động",
        body: html`<h2>Chuyển “${title}” sang tự động?</h2>
<div class="light warn"><span class="mark">⚠</span><div><strong>Ở mức tự động, bot tự gửi tin lên Zalo mà không hỏi lại.</strong>Chỉ làm khi các bản nháp đã đúng nhiều ngày liền.</div></div>
<form method="post" action="/tinh-nang/doi-che-do">
${hiddenCsrf(ctx.csrf)}<input type="hidden" name="feature" value="${feature}"><input type="hidden" name="mode" value="auto"><input type="hidden" name="confirm" value="yes">
<div class="row"><button type="submit" class="danger">Đồng ý, chuyển sang tự động</button> <a class="button secondary" href="/tinh-nang">Không, quay lại</a></div>
</form>`,
      };
    }
    try {
      ctx.deps.bot.services.modes.set(feature, target, { kind: "admin-page" }, "Đổi từ Bảng điều khiển");
      ctx.flash(`Đã chuyển “${title}” sang mức ${MODE_VI[target]}.`);
    } catch (err) {
      ctx.log.warn({ feature, mode: target, err: msgOf(err) }, "mode change refused");
      ctx.flash(err instanceof ModeError ? "Không đổi được: mức này không được phép cho tính năng đó." : "Không đổi được mức này, thử lại hoặc báo Tri.", true);
    }
    return { redirect: "/tinh-nang" };
  },
};

export const featuresRoutes: Record<string, Page> = { "/tinh-nang": list, "/tinh-nang/doi-che-do": change };
