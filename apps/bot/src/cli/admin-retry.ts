import type { AlertInput, Clock } from "@linglot/core";

const RETRY_MS = 60_000;

/**
 * Starts the admin page; when the port cannot be bound (another program holds it), raises one critical alert and
 * tries again every minute until it works. Without the page nobody can scan the Zalo QR, so this must not stay silent.
 */
export async function startAdminWithRetry<A extends { close(): Promise<void> }>(o: {
  start: () => Promise<A>;
  port: number;
  clock: Pick<Clock, "now" | "setTimer">;
  raise: (a: AlertInput) => void;
  log: { info(obj: Record<string, unknown>, msg: string): void; warn(obj: Record<string, unknown>, msg: string): void };
}): Promise<{ current(): A | undefined; close(): Promise<void> }> {
  let admin: A | undefined;
  let cancel: (() => void) | undefined;
  let closed = false;
  let alerted = false;
  const attempt = async (): Promise<void> => {
    cancel = undefined;
    try {
      const started = await o.start();
      if (closed) return void (await started.close());
      admin = started;
      if (alerted) o.log.info({ port: o.port }, "admin page started after retrying");
    } catch (err) {
      o.log.warn({ port: o.port, err: err instanceof Error ? err.message : String(err) }, "admin page could not start; retrying in a minute");
      if (!alerted) {
        alerted = true;
        o.raise({
          level: "critical", key: "admin.bind",
          titleVi: "Bảng điều khiển không mở được", titleEn: "The dashboard cannot open",
          detailVi: `Cổng ${o.port} đang do một chương trình khác giữ, nên Bảng điều khiển (và mã QR Zalo) không mở được. Bot thử lại mỗi phút. Khởi động lại máy tính; nếu vẫn vậy, báo Tri.`,
          detailEn: `Port ${o.port} is held by another program, so the dashboard (and the Zalo QR code) cannot open. The bot tries again every minute. Restart the computer; if it still happens, tell Tri.`,
        });
      }
      if (!closed) cancel = o.clock.setTimer(new Date(o.clock.now().getTime() + RETRY_MS), () => void attempt());
    }
  };
  await attempt();
  return {
    current: () => admin,
    close: async () => {
      closed = true;
      cancel?.();
      await admin?.close();
    },
  };
}
