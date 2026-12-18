import { CHANNEL_REASONS, type ChannelReason } from "@linglot/core";
import { formatVn } from "./layout.js";

/**
 * The one place that turns a channel's status reason (an English code, kept for the log) into words for people.
 * Every page that shows why Zalo is not connected goes through `channelReasonVi`; nothing shows the raw code.
 */
export const CHANNEL_REASON_VI: Record<ChannelReason, string> = {
  [CHANNEL_REASONS.waitingQr]: "Bot đang chờ quét mã QR để đăng nhập Zalo.",
  [CHANNEL_REASONS.qrFailed]: "Đăng nhập Zalo bằng mã QR chưa thành công (bị từ chối trên điện thoại hoặc lỗi mạng).",
  [CHANNEL_REASONS.qrExpired]: "Mã QR đã hết hạn nhiều lần mà chưa ai quét, nên bot ngừng tạo mã mới.",
  [CHANNEL_REASONS.devProduction]: "Bản thử nghiệm của Tri không được đăng nhập tài khoản Zalo thật.",
  [CHANNEL_REASONS.connecting]: "Bot đang kết nối với Zalo.",
  [CHANNEL_REASONS.reconnecting]: "Mất kết nối với Zalo; bot đang tự kết nối lại.",
  [CHANNEL_REASONS.takeover]: "Tài khoản Zalo của bot đang được dùng ở nơi khác (máy hoặc trình duyệt khác), nên bot đã ngừng kết nối.",
  [CHANNEL_REASONS.needsSignIn]: "Bot đã tự kết nối lại nhiều lần mà không được. Bấm “Đăng nhập lại”; nếu vẫn không được, bấm “Quét mã QR mới / Scan a new QR code”.",
  [CHANNEL_REASONS.loginStuck]: "Đăng nhập Zalo bị treo; bot sẽ tự khởi động lại / Zalo sign-in is stuck; the bot will restart itself.",
  [CHANNEL_REASONS.offline]: "Chưa có mạng, bot đang chờ mạng / Waiting for the network. Bot tự thử lại mỗi 20 phút.",
  [CHANNEL_REASONS.signInWait]: "Bot vừa đăng nhập nhiều lần nên chờ một lúc rồi mới tạo mã QR mới (để Zalo không chặn).",
  [CHANNEL_REASONS.disconnected]: "Mất kết nối với Zalo.",
};

const FALLBACK_VI = "Bot chưa nối được với Zalo.";

/** Vietnamese for a channel reason. A reason this map does not know is never shown as it is: it gets the general sentence. */
export function channelReasonVi(reason: string | undefined, retryAt?: Date): string {
  if (reason === undefined || reason === "") return FALLBACK_VI;
  if (reason === CHANNEL_REASONS.signInWait && retryAt) return `Bot vừa đăng nhập nhiều lần nên chờ tới ${formatVn(retryAt).slice(0, 5)} mới tạo mã QR mới (để Zalo không chặn).`;
  const known = (CHANNEL_REASON_VI as Record<string, string>)[reason];
  if (known !== undefined) return known;
  // `disconnected (1006)`: the code is for the log.
  if (reason.startsWith(`${CHANNEL_REASONS.disconnected} (`)) return CHANNEL_REASON_VI[CHANNEL_REASONS.disconnected];
  return FALLBACK_VI;
}
