import { join } from "node:path";
import { passwordProblem, PasswordStore } from "@linglot/admin";
import type { Command } from "./common.js";

const PROBLEM_VI = { short: "Mật khẩu cần ít nhất 8 ký tự.", long: "Mật khẩu quá dài (tối đa 200 ký tự).", mismatch: "Hai lần nhập không giống nhau." } as const;

/**
 * `admin set-password` and `admin reset-password`: the dashboard password from the machine's own console. Both work
 * on the files of the data folder, so they need no running bot; a running bot reads the new password at the next
 * sign-in. Only someone at this machine (or in its container) can run them: that is the "forgot password" path.
 */
export const adminCommand: Command = async (env, { positionals, dataDir }) => {
  const store = new PasswordStore(join(dataDir, "config"));
  const sub = positionals[0];
  if (sub === "reset-password") {
    const code = store.createResetCode(env.clock.now());
    env.out(`Mã một lần: ${code}`);
    env.out("Mở Bảng điều khiển, bấm “Quên mật khẩu?”, nhập mã này và mật khẩu mới. Mã dùng được một lần, trong 15 phút.");
    env.out(`One-time code: ${code}`);
    env.out("Open the dashboard, press “Forgot the password?”, enter this code and a new password. The code works once, for 15 minutes.");
    return 0;
  }
  if (sub === "set-password") {
    const ask = (q: string): Promise<string> => (env.askHidden ? env.askHidden(q) : env.askSecret(q));
    const pw = await ask("Mật khẩu mới / New password: ");
    const again = await ask("Nhập lại / Again: ");
    if (pw === "" && again === "") {
      env.err("Cần gõ mật khẩu trong cửa sổ lệnh, hoặc đưa vào qua stdin hai dòng giống nhau. / Type the password in a terminal, or pipe it on stdin as two identical lines.");
      return 64;
    }
    const problem = passwordProblem(pw, again);
    if (problem) {
      env.err(PROBLEM_VI[problem]);
      return 1;
    }
    store.set(pw, env.clock.now());
    env.out("Đã lưu mật khẩu Bảng điều khiển. Mọi trình duyệt đã đăng nhập trước đó phải đăng nhập lại. / The dashboard password is saved; every browser signs in again.");
    return 0;
  }
  env.err("Cách dùng: bot admin set-password | bot admin reset-password");
  return 64;
};
