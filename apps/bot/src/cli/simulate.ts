import type { Command } from "./common.js";

export const SIMULATE_ONLY_VI =
  "Lệnh simulate chỉ nhận --pilot. Mô phỏng luôn chạy trên kênh giả trong một thư mục tạm: không dùng thư mục dữ liệu thật, không kết nối Zalo.";

/**
 * `simulate`: one day of the whole bot with a restart in the middle; `simulate --pilot`: the pilot week of one class, checked
 * against the centre's requirements. Both on the fake channel and a fake clock, in a temporary folder that is deleted
 * afterwards, with a Vietnamese summary. Exit 0 when every check held, 1 otherwise. Any flag that could point at real data or
 * the Zalo channel is refused before anything runs.
 */
export const simulate: Command = async (env, { flags, positionals }) => {
  const extra = Object.keys(flags).filter((k) => k !== "pilot" && k !== "help");
  if (extra.length > 0 || positionals.length > 0) {
    env.err(SIMULATE_ONLY_VI);
    return 64;
  }
  // Loaded only here: the simulation brings the test bot, which the other commands never need.
  const { runDay, summaryVi } = await import("../simulation/day.js");
  if (flags.pilot === true) {
    env.out("Đang mô phỏng tuần thử một lớp (kênh giả, thư mục tạm)…");
    const { runPilotWeek } = await import("../simulation/pilot-week.js");
    const report = await runPilotWeek({ assetsRoot: env.assetsRoot });
    env.out(summaryVi("Tuần thử của một lớp", report));
    return report.ok ? 0 : 1;
  }
  env.out("Đang mô phỏng một ngày (kênh giả, thư mục tạm)…");
  const report = await runDay({ assetsRoot: env.assetsRoot });
  env.out(summaryVi("Mô phỏng một ngày", report));
  return report.ok ? 0 : 1;
};
