import type { Page } from "../ctx.js";
import { html } from "../html.js";
import { ago, formatVn } from "../layout.js";

const zalo: Page = {
  titleVi: "Zalo",
  get(ctx) {
    const ch = ctx.deps.bot.status().channel;
    if (ch.connected) {
      return {
        body: html`<h2>Đăng nhập Zalo</h2>
<div class="light ok"><span class="mark">✔</span><div><strong>Đã đăng nhập</strong>${ch.account ? `Tài khoản ${ch.account.name}.` : ""} Không cần quét mã QR.</div></div>`,
      };
    }
    if (!ch.needsQr) {
      return {
        body: html`<h2>Đăng nhập Zalo</h2>
<div class="light bad"><span class="mark">✖</span><div><strong>Mất kết nối Zalo</strong>${ch.reason ?? "Bot chưa nối được với Zalo."}
<div class="fix">Việc cần làm: chờ vài phút, bot tự thử lại. Nếu vẫn lỗi, bấm “Báo lỗi cho Tri” ở mục Bảo trì.</div></div></div>`,
      };
    }
    const qr = ctx.deps.qr.latest();
    const steps = html`<ol>
<li>Mở Zalo trên điện thoại của tài khoản Linglot.</li>
<li>Chọn biểu tượng quét mã QR (trong ô tìm kiếm hoặc mục Cá nhân).</li>
<li>Quét mã bên dưới và bấm xác nhận đăng nhập trên điện thoại.</li>
</ol>`;
    if (!qr) {
      return {
        refresh: true,
        body: html`<h2>Đăng nhập Zalo</h2>
<div class="light warn"><span class="mark">⚠</span><div><strong>Cần đăng nhập</strong>Đang chờ mã QR từ Zalo. Trang tự tải lại sau vài giây.</div></div>`,
      };
    }
    return {
      refresh: true,
      body: html`<h2>Đăng nhập Zalo</h2>
<div class="light bad"><span class="mark">✖</span><div><strong>Cần quét mã QR</strong>${ch.reason ?? "Bot đã bị đăng xuất khỏi Zalo."}</div></div>
${steps}
<p><img class="qr" alt="Mã QR đăng nhập Zalo" src="data:image/png;base64,${qr.png.toString("base64")}"></p>
<p class="muted">Mã tạo lúc ${formatVn(qr.at)} (${ago(qr.at, ctx.clock.now())}). Trang tự tải lại mỗi 5 giây; mã hết hạn sẽ được đổi mã mới.</p>`,
    };
  },
};
export const zaloRoutes: Record<string, Page> = { "/zalo": zalo };
