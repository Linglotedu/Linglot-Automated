import { loadMachineConfig } from "@linglot/core";
import { MOVED_FOLDER_VI, type NoteKind } from "./admin-client.js";
import type { Command } from "./common.js";

const USAGE = `Cách dùng:
  notes done <số …> [--why "<lý do>"]   (mục đã làm xong trong danh sách cần sửa, ví dụ: notes done 25 26 --why "có từ bản hôm nay")
  notes forget <số …>                   (điều Vinh đang nhớ, ví dụ: notes forget 51; điều về trung tâm hay lớp: F4; việc hẹn nhắc: R2)`;

const KINDS: Record<string, NoteKind> = { F: "fact", R: "reminder" };

/**
 * `notes done <numbers>`: closes entries of the problem list a release has settled. `notes forget <numbers>`: drops what he remembers.
 * The same as the buttons of the page Sổ tay, which only Tri can open; only through the running bot, audited, and nobody is written to.
 */
export const notes: Command = async (env, { flags, positionals, dataDir }) => {
  const [sub, ...said] = positionals;
  const ids = said.map((x) => ({ said: x, id: Number(x.replace(sub === "forget" ? /^[MFR]/iu : /^P/iu, "")), kind: KINDS[x.charAt(0).toUpperCase()] }));
  if ((sub !== "done" && sub !== "forget") || ids.length === 0 || ids.some((x) => !Number.isInteger(x.id) || x.id < 1)) {
    env.err(USAGE);
    return 64;
  }
  const api = env.adminClient(loadMachineConfig(dataDir));
  let left = 0;
  for (const { said: as, id, kind } of ids) {
    const r = await api.settleNote(sub, id, typeof flags.why === "string" ? flags.why : "", kind);
    if (r.state === "ok") env.out(sub === "done" ? `Đã đóng mục ${as}.` : `Đã bỏ điều đang nhớ số ${as}.`);
    else if (r.state === "missing") {
      env.err(`Không có số ${as}.`);
      left++;
    } else {
      env.err(r.state === "moved" ? MOVED_FOLDER_VI : r.state === "down" ? "Bot không chạy nên chưa làm được; chạy bot rồi làm lại." : `Bot đang chạy nhưng từ chối yêu cầu (HTTP ${r.status}).`);
      return r.state === "moved" ? 2 : 1;
    }
  }
  return left > 0 ? 1 : 0;
};
