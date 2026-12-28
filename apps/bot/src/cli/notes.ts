import { loadMachineConfig } from "@linglot/core";
import { MOVED_FOLDER_VI } from "./admin-client.js";
import type { Command } from "./common.js";

const USAGE = `Cách dùng:
  notes done <số …> [--why "<lý do>"]   (mục đã làm xong trong danh sách cần sửa, ví dụ: notes done 25 26 --why "có từ bản hôm nay")
  notes forget <số …>                   (điều Vinh đang nhớ, ví dụ: notes forget 51)`;

/**
 * `notes done <numbers>`: closes entries of the problem list a release has settled. `notes forget <numbers>`: drops what he remembers.
 * The same as the buttons of the page Sổ tay, which only Tri can open; only through the running bot, audited, and nobody is written to.
 */
export const notes: Command = async (env, { flags, positionals, dataDir }) => {
  const [sub, ...said] = positionals;
  const ids = said.map((x) => Number(x.replace(/^[MP]/iu, "")));
  if ((sub !== "done" && sub !== "forget") || ids.length === 0 || ids.some((x) => !Number.isInteger(x) || x < 1)) {
    env.err(USAGE);
    return 64;
  }
  const api = env.adminClient(loadMachineConfig(dataDir));
  let left = 0;
  for (const id of new Set(ids)) {
    const r = await api.settleNote(sub, id, typeof flags.why === "string" ? flags.why : "");
    if (r.state === "ok") env.out(sub === "done" ? `Đã đóng mục ${id}.` : `Đã bỏ điều đang nhớ số ${id}.`);
    else if (r.state === "missing") {
      env.err(`Không có số ${id}.`);
      left++;
    } else {
      env.err(r.state === "moved" ? MOVED_FOLDER_VI : r.state === "down" ? "Bot không chạy nên chưa làm được; chạy bot rồi làm lại." : `Bot đang chạy nhưng từ chối yêu cầu (HTTP ${r.status}).`);
      return r.state === "moved" ? 2 : 1;
    }
  }
  return left > 0 ? 1 : 0;
};
