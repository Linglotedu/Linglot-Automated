import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { adminCommand } from "./admin-cmd.js";
import { backup, restore } from "./backup.js";
import { check } from "./check.js";
import type { Command, Flags } from "./common.js";
import { doctor } from "./doctor.js";
import type { CliEnv } from "./env.js";
import { features } from "./features.js";
import { gradingEval } from "./grading-eval.js";
import { loadBook } from "./load-book.js";
import { migrateCommand } from "./migrate.js";
import { notes } from "./notes.js";
import { selfTestCommand } from "./self-test.js";
import { settings } from "./settings.js";
import { simulate } from "./simulate.js";
import { start } from "./start.js";
import { talk } from "./talk.js";

const COMMANDS: Record<string, Command> = {
  start, admin: adminCommand, "self-test": selfTestCommand, check, doctor, migrate: migrateCommand, backup, restore, features, simulate, settings, notes, "grading-eval": gradingEval, "load-book": loadBook, talk,
};

export const USAGE_VI = `Cách dùng: bot <lệnh> [tuỳ chọn]
  start [--dry-run] [--fake-channel] [--i-stopped-production]   chạy bot
  self-test [--data <thư mục>]                                    tự kiểm tra (không dùng mạng)
  check [--allow-signin]                                          kiểm tra kết nối Zalo qua bot đang chạy
  doctor                                                          kiểm tra sức khoẻ toàn bộ
  migrate [--dry-run] [--data <thư mục>]                          cập nhật cơ sở dữ liệu
  backup [--media] [--for-move]                                   sao lưu (hoặc chuẩn bị chuyển máy)
  restore <tệp> [--force]                                         khôi phục từ bản sao lưu
  features                                                        danh sách tính năng và chế độ
  simulate                                                        mô phỏng một ngày của cả bot trên kênh giả
  simulate --pilot                                                mô phỏng tuần thử của một lớp trên kênh giả
  grading-eval --folder <thư mục>                                 chạy bộ chấm thử, ghi kết quả từng trình độ (tốn phí AI)
  load-book <thư mục>                                             nạp một quyển sách đã chuẩn bị sẵn (book.json và ảnh các trang), không dùng AI
  talk --file <kịch bản.json> [--live | --print-prompt]           nói chuyện thử với Vinh theo kịch bản, không gửi gì (--live: AI thật, tối đa 20 lượt; --print-prompt: ghi nguyên văn lời nhắc ra tệp, không gọi AI)
  settings set <phạm vi.đường dẫn> <giá trị> [--class <lớp>]      đặt giá trị riêng cho một cài đặt, qua bot đang chạy (cho Tri)
  settings reset <phạm vi.đường dẫn> [--class <lớp>]              bỏ giá trị riêng của một cài đặt (cho Tri)
  notes done <số …> [--why "<lý do>"]                             đóng các mục đã làm xong ở trang Sổ tay, qua bot đang chạy (cho Tri)
  notes forget <số …>                                             bỏ các điều đang nhớ ở trang Sổ tay (cho Tri)
  admin set-password                                              đặt mật khẩu Bảng điều khiển (gõ trên máy này)
  admin reset-password                                            in mã một lần để đặt lại mật khẩu (quên mật khẩu)
Mọi lệnh nhận --data <thư mục> để chọn thư mục dữ liệu.`;

/** Parses the command line and runs the command. Returns the exit code; never calls process.exit. */
export async function runCli(argv: string[], env: CliEnv): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        data: { type: "string" },
        "dry-run": { type: "boolean" },
        "fake-channel": { type: "boolean" },
        "i-stopped-production": { type: "boolean" },
        media: { type: "boolean" },
        "for-move": { type: "boolean" },
        "allow-signin": { type: "boolean" },
        force: { type: "boolean" },
        pilot: { type: "boolean" },
        class: { type: "string" },
        why: { type: "string" },
        folder: { type: "string" },
        file: { type: "string" },
        live: { type: "boolean" },
        "print-prompt": { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (err) {
    env.err(`${err instanceof Error ? err.message : String(err)}\n${USAGE_VI}`);
    return 64;
  }
  const [name, ...positionals] = parsed.positionals;
  const command = name ? COMMANDS[name] : undefined;
  if (parsed.values.help || !command) {
    (command || parsed.values.help ? env.out : env.err)(name && !command ? `Không có lệnh "${name}".\n${USAGE_VI}` : USAGE_VI);
    return command || parsed.values.help ? 0 : 64;
  }
  const flags = parsed.values as Flags;
  const dataDir = flags.data !== undefined ? resolve(flags.data) : env.dataDir;
  try {
    return await command(env, { flags, positionals, dataDir });
  } catch (err) {
    env.err(`✗ Lỗi: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
}
