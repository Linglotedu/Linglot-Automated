import type { Command } from "./common.js";

export const SIMULATE_ONLY_DAYS_VI =
  "Lệnh simulate chỉ nhận --days <số ngày>. Mô phỏng luôn chạy trên kênh giả trong một thư mục tạm: không dùng thư mục dữ liệu thật, không kết nối Zalo.";
export const SIMULATE_DAYS_VI = "--days phải là số ngày từ 1 đến 7 (mô phỏng tuần Phase 0).";

/**
 * `simulate [--days N]`: runs the Phase 0 week (or its first N days) on the fake channel and a fake clock, in a temporary
 * folder that is deleted afterwards, and prints a Vietnamese summary. Exit 0 when every check held, 1 otherwise.
 * Any flag that could point at real data or the Zalo channel is refused before anything runs.
 */
export const simulate: Command = async (env, { flags, positionals }) => {
  const extra = Object.keys(flags).filter((k) => k !== "days" && k !== "help");
  if (extra.length > 0 || positionals.length > 0) {
    env.err(SIMULATE_ONLY_DAYS_VI);
    return 64;
  }
  const days = flags.days === undefined ? 7 : Number(flags.days);
  if (!Number.isInteger(days) || days < 1 || days > 7) {
    env.err(SIMULATE_DAYS_VI);
    return 64;
  }
  env.out(`Đang mô phỏng ${days} ngày (kênh giả, thư mục tạm)…`);
  // Loaded only here: the simulation brings the test bot, which the other commands never need.
  const { runPhase0Week, summaryVi } = await import("../simulation/phase0-week.js");
  const report = await runPhase0Week({ days, assetsRoot: env.assetsRoot });
  env.out(summaryVi(report));
  return report.ok ? 0 : 1;
};
