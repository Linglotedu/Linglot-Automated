import { isMoved, loadMachineConfig } from "@linglot/core";
import { MOVED_FOLDER_VI } from "./admin-client.js";
import type { Command } from "./common.js";

/**
 * `secret set <NAME>`: keeps a key that a program made, read from standard input or typed unseen; nothing of it is printed. Keys that people
 * hold are entered on the dashboard.
 */
export const secret: Command = async (env, { positionals, dataDir }) => {
  const [sub, name] = positionals;
  if (sub !== "set" || name === undefined || !/^[A-Z][A-Z0-9_]{2,60}$/u.test(name)) {
    env.err("Cách dùng: secret set <TÊN_KHÓA>   (khóa đọc từ đầu vào chuẩn, không hiện ra)");
    return 64;
  }
  if (isMoved(dataDir)) {
    env.err(MOVED_FOLDER_VI);
    return 2;
  }
  const value = (await (env.askHidden ?? env.askSecret)(`${name}:`)).trim();
  if (value === "") {
    env.err("Chưa có gì để lưu.");
    return 1;
  }
  await env.createHost(loadMachineConfig(dataDir)).secrets.set(name, value);
  env.out(`✓ Đã lưu ${name}.`);
  return 0;
};
