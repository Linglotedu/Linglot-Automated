import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { KNOWN_SECRET_NAMES } from "@linglot/host";
import type { Db } from "@linglot/core";
import type { PageCtx } from "./ctx.js";
import { ago, formatVn } from "./layout.js";
import { channelReasonVi } from "./reasons.js";

export type LightLevel = "ok" | "warn" | "bad" | "off";
export type Light = { id: string; level: LightLevel; titleVi: string; detailVi: string; fixVi?: string; fixPath?: string };

const AI_KEYS = KNOWN_SECRET_NAMES.filter((n) => n.startsWith("AI_"));
const BACKUP_STALE_MS = 36 * 3_600_000;

export async function hasAiKey(ctx: PageCtx): Promise<boolean> {
  for (const n of AI_KEYS) {
    try {
      const m = await ctx.deps.secrets.meta(n);
      if (m && !m.unreadable) return true;
    } catch {
      // unreadable counts as missing
    }
  }
  return false;
}

export function backupFiles(dataDir: string): { name: string; bytes: number; at: Date }[] {
  const dir = join(dataDir, "backups");
  if (!existsSync(dir)) return [];
  const out: { name: string; bytes: number; at: Date }[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (!e.isFile() || !/\.(tar\.gz|lglbk)$/.test(e.name)) continue;
    const st = statSync(join(dir, e.name));
    out.push({ name: e.name, bytes: st.size, at: st.mtime });
  }
  return out.sort((a, b) => b.at.getTime() - a.at.getTime());
}

export function lastSendAt(db: Db): Date | undefined {
  const row = db.prepare("SELECT MAX(sent_at) AS at FROM outbox WHERE state = 'sent'").get() as { at: string | null };
  return row.at ? new Date(row.at) : undefined;
}

/** The status lights: every red or yellow one carries one sentence and what to do. */
export async function statusLights(ctx: PageCtx): Promise<Light[]> {
  const s = ctx.deps.bot.status();
  const now = ctx.clock.now();
  const lights: Light[] = [];

  if (s.phase === "failed" || s.phase === "needs-attention") {
    lights.push({ id: "bot", level: "bad", titleVi: "Bot cần được xem", detailVi: s.reasonVi ?? "Bot không hoạt động bình thường.", fixVi: "Chụp màn hình trang này gửi Tri, hoặc bấm “Báo lỗi cho Tri” ở mục Bảo trì.", fixPath: "/bao-tri" });
  } else if (s.phase === "starting") {
    lights.push({ id: "bot", level: "warn", titleVi: "Bot đang khởi động", detailVi: "Chờ vài phút rồi tải lại trang.", fixVi: "Nếu quá 10 phút vẫn thế, báo Tri." });
  } else if (s.phase === "stopping" || s.phase === "stopped") {
    lights.push({ id: "bot", level: "off", titleVi: "Bot đang dừng", detailVi: "Bot đang tắt.", fixVi: "Bình thường nó sẽ tự chạy lại; nếu không, báo Tri." });
  }

  if (s.channel.connected) {
    lights.push({ id: "zalo", level: "ok", titleVi: "Zalo: đã kết nối", detailVi: s.channel.account ? `Tài khoản ${s.channel.account.name}.` : "Đã đăng nhập." });
  } else if (s.channel.needsQr || s.phase === "needs-qr") {
    lights.push({ id: "zalo", level: "bad", titleVi: "Zalo: cần đăng nhập lại", detailVi: "Bot đã bị đăng xuất khỏi Zalo nên chưa đọc hay gửi được tin.", fixVi: "Mở mục Zalo và quét mã QR bằng điện thoại.", fixPath: "/zalo" });
  } else {
    lights.push({ id: "zalo", level: "bad", titleVi: "Zalo: mất kết nối", detailVi: channelReasonVi(s.channel.reason, s.channel.retryAt), fixVi: "Nếu vừa mất kết nối, chờ vài phút, bot tự thử lại. Nếu bot đã ngừng kết nối hoặc vẫn đỏ sau 10 phút, mở mục Zalo và bấm “Đăng nhập lại”.", fixPath: "/zalo" });
  }

  if (await hasAiKey(ctx)) lights.push({ id: "ai", level: "ok", titleVi: "AI: đã có khoá", detailVi: "Bot có khoá để dùng AI." });
  else lights.push({ id: "ai", level: "warn", titleVi: "AI: chưa có khoá", detailVi: "Các việc cần AI sẽ phải chờ.", fixVi: "Nhập khoá AI trong mục Cài đặt.", fixPath: "/cai-dat" });

  lights.push({ id: "google", level: "off", titleVi: "Google: chưa dùng", detailVi: "Sẽ có ở giai đoạn sau." });

  const q = s.queue;
  if (s.familyHold) {
    lights.push({ id: "queue", level: "warn", titleVi: "Hàng đợi: đang giữ tin gửi cho phụ huynh/học viên", detailVi: s.familyHold, fixVi: "Kiểm tra đồng hồ máy tính (ngày giờ) rồi báo Tri nếu vẫn bị giữ." });
  } else {
    lights.push({ id: "queue", level: "ok", titleVi: `Hàng đợi: ${q.queued} tin chờ gửi`, detailVi: `${q.drafts} bản nháp chờ xem.` });
  }

  const sent = lastSendAt(ctx.deps.bot.services.db);
  lights.push({ id: "lastSend", level: "off", titleVi: "Tin gửi gần nhất", detailVi: sent ? `${formatVn(sent)} (${ago(sent, now)})` : "Chưa gửi tin nào." });

  const backups = backupFiles(ctx.deps.dataDir);
  const newest = backups[0];
  if (!newest) lights.push({ id: "backup", level: "warn", titleVi: "Sao lưu: chưa có bản nào", detailVi: "Chưa có bản sao lưu nào trên máy này.", fixVi: "Bấm “Sao lưu ngay” ở mục Bảo trì.", fixPath: "/bao-tri" });
  else if (now.getTime() - newest.at.getTime() > BACKUP_STALE_MS) lights.push({ id: "backup", level: "warn", titleVi: "Sao lưu: đã cũ", detailVi: `Bản gần nhất là ${formatVn(newest.at)} (${ago(newest.at, now)}).`, fixVi: "Bấm “Sao lưu ngay” ở mục Bảo trì và báo Tri nếu bản tự động không chạy.", fixPath: "/bao-tri" });
  else lights.push({ id: "backup", level: "ok", titleVi: "Sao lưu: gần đây", detailVi: `Bản gần nhất ${formatVn(newest.at)}.` });

  lights.push({ id: "version", level: "off", titleVi: `Phiên bản ${ctx.deps.version}`, detailVi: s.dryRun ? "Đang chạy thử: không gửi gì lên Zalo." : "Chạy thật." });
  return lights;
}
