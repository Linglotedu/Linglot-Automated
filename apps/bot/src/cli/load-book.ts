import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { DB_FILE, isMoved, openDatabase } from "@linglot/core";
import { BOOK_FILE, loadPreparedBook } from "@linglot/pack-linglot";
import type { Command } from "./common.js";

/**
 * `load-book <folder>`: puts a book prepared by hand in the centre's library, in place of the copy kept before. The bot may keep
 * running: homework waiting for a key of this book finds it within a minute. Uses no AI.
 */
export const loadBook: Command = async (env, { positionals, dataDir }) => {
  const folder = positionals[0] === undefined ? undefined : resolve(positionals[0]);
  if (folder === undefined || !existsSync(join(folder, BOOK_FILE))) {
    env.err(`Cách dùng: load-book <thư mục có ${BOOK_FILE} và ảnh các trang> [--data <thư mục dữ liệu>]`);
    return 64;
  }
  if (isMoved(dataDir)) {
    env.err("Thư mục dữ liệu này đã chuyển sang máy khác (có MOVED.txt); nạp sách trên máy mới. / This data folder moved to another computer.");
    return 2;
  }
  const dbFile = join(dataDir, DB_FILE);
  if (!existsSync(dbFile)) {
    env.err(`Chưa có cơ sở dữ liệu trong ${dataDir}. / No database in this data folder.`);
    return 1;
  }
  const db = openDatabase(dbFile);
  try {
    const b = await loadPreparedBook(folder, { db, clock: env.clock, dataDir });
    env.out(`✓ ${b.replaced ? "Đã thay" : "Đã thêm"} ${b.title}: ${b.sheets} ảnh, ${b.pages} trang có số, ${b.keys} trang có đáp án.`);
    if (b.teachers.length > 0) env.out(`  Giữ đáp án thầy cô đã sửa ở trang ${b.teachers.join(", ")}.`);
    return 0;
  } finally {
    db.close();
  }
};
