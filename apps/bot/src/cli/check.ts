import { channelContractChecks, loadMachineConfig, type CheckResult } from "@linglot/core";
import { MOVED_FOLDER_VI } from "./admin-client.js";
import { fileLog, type Command } from "./common.js";

export const CHECK_REFUSAL_VI = "Bot đang không chạy; `check` không đăng nhập Zalo từ bản phát triển.";
export const CHECK_REJECTED_VI = "Bot đang chạy nhưng từ chối kết nối (sai mã).";
const CONFIRM_VI = "Bot chính trên máy thật đã DỪNG chưa? Hai phiên Zalo cùng lúc sẽ đá nhau ra. Gõ \"co\" nếu đã dừng: ";

function print(out: (l: string) => void, results: CheckResult[]): number {
  for (const r of results) out(`${r.skipped ? "–" : r.ok ? "✓" : "✗"} ${r.id}: ${r.detailVi}`);
  return results.every((r) => r.ok || r.skipped) ? 0 : 1;
}

/**
 * `check [--allow-signin]`: the live channel check. Asks the running bot (admin API) so there is never a second
 * Zalo session. With no bot running it refuses, unless `--allow-signin` on a development host and the person
 * confirms the production bot is stopped; then it signs in itself and runs the read-only contract.
 */
export const check: Command = async (env, { flags, dataDir }) => {
  const machine = loadMachineConfig(dataDir);
  const answer = await env.adminClient(machine).check();
  if (answer.state === "ok") return print(env.out, answer.results);
  if (answer.state === "refused") {
    // A bot is running: never sign in beside it. 503 is the page of a moved folder.
    env.err(answer.status === 503 ? MOVED_FOLDER_VI : `${CHECK_REJECTED_VI} (HTTP ${answer.status})`);
    return 1;
  }
  if (flags["allow-signin"] !== true || machine.host !== "dev") {
    env.err(CHECK_REFUSAL_VI);
    return 1;
  }
  if (!(await env.confirm(CONFIRM_VI))) {
    env.err("Chưa xác nhận bot chính đã dừng; không đăng nhập.");
    return 1;
  }
  const log = fileLog(dataDir, env.clock);
  const channel = env.createChannel({ machine, log, clock: env.clock, allowProductionInDev: true });
  try {
    await channel.start(() => {});
    return print(env.out, await channelContractChecks(channel, { canSend: false }));
  } finally {
    (channel as { stop?: () => void }).stop?.();
    await log.close();
  }
};
