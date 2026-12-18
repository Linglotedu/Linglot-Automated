import { SignInRefusedError } from "@linglot/core";
import type { Page, PageCtx } from "../ctx.js";
import { html, type Safe } from "../html.js";
import { ago, formatVn, hiddenCsrf } from "../layout.js";
import { channelReasonVi } from "../reasons.js";
import { SIGN_IN_PER_HOUR } from "../sign-in-limit.js";

const hhmm = (d: Date): string => formatVn(d).slice(0, 5);

/** The "Đăng nhập lại" button with the rate limit shown beside it; nothing when the channel cannot sign in again. */
function signInAgainForm(ctx: PageCtx): Safe {
  if (!ctx.deps.channel.signInAgain) return html``;
  const st = ctx.signIn.state();
  const note = st.nextAt
    ? html`Vừa bấm đăng nhập lại; có thể bấm lần nữa lúc ${hhmm(st.nextAt)}.`
    : html`Mỗi lần bấm, bot tạo một mã QR mới. Tối đa 1 lần mỗi 2 phút và ${SIGN_IN_PER_HOUR} lần mỗi giờ (còn ${st.left} lần trong giờ này), để Zalo không chặn.`;
  return html`<form method="post" action="/zalo/dang-nhap-lai">${hiddenCsrf(ctx.csrf)}
<div class="row"><button type="submit"${st.nextAt ? " disabled" : ""}>Đăng nhập lại</button></div>
<p class="muted">${note}</p></form>`;
}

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
    const again = signInAgainForm(ctx);
    if (!ch.needsQr) {
      return {
        body: html`<h2>Đăng nhập Zalo</h2>
<div class="light bad"><span class="mark">✖</span><div><strong>Mất kết nối Zalo</strong>${channelReasonVi(ch.reason)}
<div class="fix">Việc cần làm: nếu vừa mất kết nối, chờ vài phút, bot tự thử lại. Nếu bot đã ngừng kết nối hoặc vẫn đỏ sau 10 phút, bấm “Đăng nhập lại” rồi quét mã QR. Nếu vẫn lỗi, bấm “Báo lỗi cho Tri” ở mục Bảo trì.</div></div></div>
${again}`,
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
<div class="light warn"><span class="mark">⚠</span><div><strong>Cần đăng nhập</strong>${channelReasonVi(ch.reason)} Đang chờ mã QR từ Zalo. Trang tự tải lại sau vài giây.</div></div>
${again}`,
      };
    }
    return {
      refresh: true,
      body: html`<h2>Đăng nhập Zalo</h2>
<div class="light bad"><span class="mark">✖</span><div><strong>Cần quét mã QR</strong>${channelReasonVi(ch.reason)}</div></div>
${steps}
<p><img class="qr" alt="Mã QR đăng nhập Zalo" src="data:image/png;base64,${qr.png.toString("base64")}"></p>
<p class="muted">Mã tạo lúc ${formatVn(qr.at)} (${ago(qr.at, ctx.clock.now())}). Trang tự tải lại mỗi 5 giây; mã hết hạn sẽ được đổi mã mới. Nếu mã không đổi nữa, bấm “Đăng nhập lại”.</p>
${again}`,
    };
  },
};

const signInAgain: Page = {
  titleVi: "Zalo",
  async post(ctx) {
    const { channel } = ctx.deps;
    if (!channel.signInAgain) {
      ctx.flash("Kênh Zalo này không đăng nhập lại được từ trang này. Khởi động lại máy tính một lần.", true);
      return { redirect: "/zalo" };
    }
    if (channel.status().connected) {
      ctx.flash("Zalo đang kết nối, không cần đăng nhập lại.");
      return { redirect: "/zalo" };
    }
    const st = ctx.signIn.state();
    if (st.nextAt) {
      ctx.flash(`Chưa đăng nhập lại: vừa thử gần đây. Có thể bấm lại lúc ${hhmm(st.nextAt)}.`, true);
      return { redirect: "/zalo" };
    }
    try {
      await channel.signInAgain();
      ctx.signIn.record();
      ctx.deps.qr.clear();
      ctx.log.info({}, "fresh Zalo sign-in started from the admin page");
      ctx.flash("Đã bắt đầu đăng nhập lại. Mã QR mới hiện ở đây sau vài giây; quét bằng Zalo trên điện thoại.");
    } catch (err) {
      if (err instanceof SignInRefusedError) {
        ctx.flash(err.why === "connected" ? "Zalo đang kết nối, không cần đăng nhập lại." : "Bot chưa khởi động xong; thử lại sau vài phút.", err.why !== "connected");
      } else {
        ctx.signIn.record();
        ctx.log.error({ err }, "fresh Zalo sign-in failed to start");
        ctx.flash("Không bắt đầu đăng nhập lại được. Thử lại sau vài phút hoặc báo Tri.", true);
      }
    }
    return { redirect: "/zalo" };
  },
};

export const zaloRoutes: Record<string, Page> = { "/zalo": zalo, "/zalo/dang-nhap-lai": signInAgain };
