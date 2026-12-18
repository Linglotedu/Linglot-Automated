import { CHANNEL_REASONS, SIGN_IN_PER_HOUR, SignInRefusedError, type SignInRefusal } from "@linglot/core";
import type { Page, PageCtx } from "../ctx.js";
import { html, type Safe } from "../html.js";
import { ago, formatVn, hiddenCsrf } from "../layout.js";
import { channelReasonVi } from "../reasons.js";

const hhmm = (d: Date): string => formatVn(d).slice(0, 5);

const REFUSAL_VI: Record<SignInRefusal, string> = {
  connected: "Zalo đang kết nối, không cần đăng nhập lại.",
  "not-started": "Bot chưa khởi động xong; thử lại sau vài phút.",
  reconnecting: "Bot đang tự kết nối lại, cô chờ vài phút.",
  "qr-live": "Mã QR đang hiện ở trang Zalo, cô quét mã đó.",
  "too-soon": "Bot vừa thử đăng nhập bằng phiên đã lưu; chờ khoảng 2 phút rồi bấm lại.",
  "signing-in": "Bot đang đăng nhập, cô chờ một chút / Signing in, please wait.",
};

export const SCAN_QR_LABEL = "Quét mã QR mới / Scan a new QR code";

/**
 * The person's own way to a QR code, whatever the saved session does: offered whenever Zalo is not connected and no
 * QR code is showing. Counted by the QR sign-in limit (the channel waits when over it).
 */
function scanQrForm(ctx: PageCtx): Safe {
  const ch = ctx.deps.channel;
  if (!ch.startQrSignIn || !ch.qrSignInState) return html``;
  // Hidden while connected, while a code shows, and while a login runs (one Zalo login at a time).
  if (ch.qrSignInState() !== "allowed") return html``;
  return html`<form method="post" action="/zalo/quet-qr">${hiddenCsrf(ctx.csrf)}
<div class="row"><button type="submit" class="secondary">${SCAN_QR_LABEL}</button></div>
<p class="muted">Chỉ dùng khi “Đăng nhập lại” không được: bot tạo mã QR mới ngay (tính vào giới hạn mã QR).</p></form>`;
}

/** "allowed", or why "Đăng nhập lại" is not offered now. A channel that cannot sign in again offers nothing. */
function signInState(ctx: PageCtx): ReturnType<NonNullable<PageCtx["deps"]["channel"]["signInAgainState"]>> | "unsupported" {
  const ch = ctx.deps.channel;
  if (!ch.signInAgain || !ch.signInAgainState) return "unsupported";
  return ch.signInAgainState();
}

/** The "Đăng nhập lại" button with the rate limit shown beside it, only in an end state of the channel. */
function signInAgainForm(ctx: PageCtx): Safe {
  const state = signInState(ctx);
  if (state === "unsupported" || state === "connected") return html``;
  if (state !== "allowed") return html`<p class="muted">${REFUSAL_VI[state]}</p>`;
  const st = ctx.signIn.state();
  // The saved session is always tried first and is not counted; only a new QR code is.
  const note = st.nextAt
    ? html`Bot thử phiên đăng nhập đã lưu trước. Nếu cần mã QR mới, bot vừa tạo mã gần đây nên phải chờ tới ${hhmm(st.nextAt)}.`
    : html`Bot thử phiên đăng nhập đã lưu trước; nếu không được thì tạo một mã QR mới. Mã QR tối đa 1 lần mỗi 2 phút và ${SIGN_IN_PER_HOUR} lần mỗi giờ (còn ${st.left} lần trong giờ này), để Zalo không chặn.`;
  return html`<form method="post" action="/zalo/dang-nhap-lai">${hiddenCsrf(ctx.csrf)}
<div class="row"><button type="submit">Đăng nhập lại</button></div>
<p class="muted">${note}</p></form>`;
}

const zalo: Page = {
  titleVi: "Zalo",
  get(ctx) {
    const ch = ctx.deps.bot.status().channel;
    const why = channelReasonVi(ch.reason, ch.retryAt);
    if (ch.connected) {
      return {
        body: html`<h2>Đăng nhập Zalo</h2>
<div class="light ok"><span class="mark">✔</span><div><strong>Đã đăng nhập</strong>${ch.account ? `Tài khoản ${ch.account.name}.` : ""} Không cần quét mã QR.</div></div>`,
      };
    }
    const again = html`${signInAgainForm(ctx)}${scanQrForm(ctx)}`;
    if (ch.reason === CHANNEL_REASONS.signInWait) {
      // No QR is coming until then: only the wait, never an old code or "Đang chờ mã QR".
      return {
        refresh: true,
        body: html`<h2>Đăng nhập Zalo</h2>
<div class="light warn"><span class="mark">⚠</span><div><strong>Chờ trước khi tạo mã QR mới</strong>${why} Trang tự tải lại; khi tới giờ, mã QR hiện ở đây.</div></div>`,
      };
    }
    if (!ch.needsQr) {
      return {
        body: html`<h2>Đăng nhập Zalo</h2>
<div class="light bad"><span class="mark">✖</span><div><strong>Mất kết nối Zalo</strong>${why}
<div class="fix">Việc cần làm: nếu bot đang tự kết nối lại, chờ vài phút. Nếu bot đã ngừng kết nối, bấm “Đăng nhập lại” rồi quét mã QR. Nếu vẫn lỗi, bấm “Báo lỗi cho Tri” ở mục Bảo trì.</div></div></div>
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
<div class="light warn"><span class="mark">⚠</span><div><strong>Cần đăng nhập</strong>${why} Đang chờ mã QR từ Zalo. Trang tự tải lại sau vài giây.</div></div>
${again}`,
      };
    }
    return {
      refresh: true,
      body: html`<h2>Đăng nhập Zalo</h2>
<div class="light bad"><span class="mark">✖</span><div><strong>Cần quét mã QR</strong>${why}</div></div>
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
    const state = signInState(ctx);
    if (state === "unsupported" || !channel.signInAgain) {
      ctx.flash("Kênh Zalo này không đăng nhập lại được từ trang này. Khởi động lại máy tính một lần.", true);
      return { redirect: "/zalo" };
    }
    if (state !== "allowed") {
      ctx.flash(REFUSAL_VI[state], state !== "connected");
      return { redirect: "/zalo" };
    }
    try {
      // The channel tries the saved session first; a QR it then needs goes through the shared limit (it waits if over).
      await channel.signInAgain();
      ctx.deps.qr.clear();
      ctx.log.info({}, "sign-in again started from the admin page");
      const now = channel.status();
      ctx.flash(now.connected
        ? "Đã kết nối / Connected."
        : now.reason === CHANNEL_REASONS.connecting
        ? "Đang kết nối bằng phiên đã lưu…"
        : now.reason === CHANNEL_REASONS.offline
          ? "Chưa có mạng, bot sẽ tự thử lại."
          : now.reason === CHANNEL_REASONS.signInWait
            ? "Phiên đã lưu không dùng được, và bot vừa tạo mã QR gần đây nên phải chờ; trang ghi giờ sẽ tạo mã mới."
            : "Đã bắt đầu đăng nhập lại. Nếu cần quét, mã QR mới hiện ở đây sau vài giây; quét bằng Zalo trên điện thoại.", now.reason === CHANNEL_REASONS.needsSignIn);
    } catch (err) {
      if (err instanceof SignInRefusedError) {
        ctx.flash(REFUSAL_VI[err.why], err.why !== "connected");
      } else {
        ctx.log.error({ err }, "fresh Zalo sign-in failed to start");
        ctx.flash("Không bắt đầu đăng nhập lại được. Thử lại sau vài phút hoặc báo Tri.", true);
      }
    }
    return { redirect: "/zalo" };
  },
};

const scanQr: Page = {
  titleVi: "Zalo",
  async post(ctx) {
    const { channel } = ctx.deps;
    if (!channel.startQrSignIn) {
      ctx.flash("Kênh Zalo này không tạo mã QR mới từ trang này được.", true);
      return { redirect: "/zalo" };
    }
    try {
      await channel.startQrSignIn();
      ctx.deps.qr.clear();
      ctx.log.info({}, "fresh QR sign-in chosen on the admin page");
      ctx.flash(channel.status().reason === CHANNEL_REASONS.signInWait
        ? "Bot vừa tạo mã QR gần đây nên phải chờ; trang ghi giờ sẽ tạo mã mới."
        : "Đang tạo mã QR mới. Mã hiện ở đây sau vài giây; quét bằng Zalo trên điện thoại.");
    } catch (err) {
      if (err instanceof SignInRefusedError) ctx.flash(REFUSAL_VI[err.why], err.why !== "connected");
      else {
        ctx.log.error({ err }, "fresh QR sign-in failed to start");
        ctx.flash("Không tạo được mã QR mới. Thử lại sau vài phút hoặc báo Tri.", true);
      }
    }
    return { redirect: "/zalo" };
  },
};

export const zaloRoutes: Record<string, Page> = { "/zalo": zalo, "/zalo/dang-nhap-lai": signInAgain, "/zalo/quet-qr": scanQr };
