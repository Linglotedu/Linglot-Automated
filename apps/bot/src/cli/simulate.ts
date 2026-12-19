import type { Command } from "./common.js";

export const SIMULATE_ONLY_DAYS_VI =
  "Lệnh simulate chỉ nhận --days <số ngày>, hoặc --phase 1 [--weeks 1|2]. Mô phỏng luôn chạy trên kênh giả trong một thư mục tạm: không dùng thư mục dữ liệu thật, không kết nối Zalo.";
export const SIMULATE_DAYS_VI = "--days phải là số ngày từ 1 đến 7 (mô phỏng tuần Phase 0).";
export const SIMULATE_PHASE_VI = "--phase chỉ nhận 0 hoặc 1; --weeks (chỉ với --phase 1) là 1 hoặc 2.";

/**
 * `simulate [--days N]`: runs the Phase 0 week (or its first N days); `simulate --phase 1 [--weeks 1|2]` runs the short
 * Phase 1 weeks. Both on the fake channel and a fake clock, in a temporary folder that is deleted afterwards, and print a
 * Vietnamese summary. Exit 0 when every check held, 1 otherwise. Any flag that could point at real data or the Zalo
 * channel is refused before anything runs.
 */
export const simulate: Command = async (env, { flags, positionals }) => {
  const extra = Object.keys(flags).filter((k) => k !== "days" && k !== "help" && k !== "phase" && k !== "weeks");
  if (extra.length > 0 || positionals.length > 0) {
    env.err(SIMULATE_ONLY_DAYS_VI);
    return 64;
  }
  const phase = flags.phase === undefined ? 0 : Number(flags.phase);
  if (phase !== 0 && phase !== 1) {
    env.err(SIMULATE_PHASE_VI);
    return 64;
  }
  if (phase === 1) {
    const weeks = flags.weeks === undefined ? 1 : Number(flags.weeks);
    if ((weeks !== 1 && weeks !== 2) || flags.days !== undefined) {
      env.err(SIMULATE_PHASE_VI);
      return 64;
    }
    env.out(`Đang mô phỏng Giai đoạn 1, ${weeks} tuần (kênh giả, thư mục tạm)…`);
    const { runPhase1Weeks, summaryPhase1Vi } = await import("../simulation/phase1-weeks.js");
    const report = await runPhase1Weeks({ weeks, assetsRoot: env.assetsRoot });
    env.out(summaryPhase1Vi(report));
    return report.ok ? 0 : 1;
  }
  if (flags.weeks !== undefined) {
    env.err(SIMULATE_PHASE_VI);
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
