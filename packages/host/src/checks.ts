import { statfs } from "node:fs/promises";
import { dirname } from "node:path";
import { existsSync } from "node:fs";
import type { HostCheck } from "./types.js";

export const MIN_FREE_BYTES = 2 * 1024 ** 3;

export const defaultStatfs = async (path: string): Promise<{ bavail: number; bsize: number }> => {
  let p = path;
  while (!existsSync(p) && dirname(p) !== p) p = dirname(p);
  const s = await statfs(p);
  return { bavail: Number(s.bavail), bsize: Number(s.bsize) };
};

/** Free space on the data volume must be at least 2 GB. */
export async function diskCheck(dataDir: string, fn: (p: string) => Promise<{ bavail: number; bsize: number }>): Promise<HostCheck> {
  try {
    const s = await fn(dataDir);
    const free = s.bavail * s.bsize;
    if (free >= MIN_FREE_BYTES) return { id: "disk", ok: true, messageVi: `Ổ đĩa còn ${(free / 1024 ** 3).toFixed(1)} GB trống.` };
    return {
      id: "disk",
      ok: false,
      messageVi: `Ổ đĩa chỉ còn ${(free / 1024 ** 3).toFixed(1)} GB trống (cần ít nhất 2 GB).`,
      fixVi: "Xóa bớt tệp không cần thiết hoặc chuyển thư mục dữ liệu sang ổ đĩa còn trống nhiều hơn.",
    };
  } catch (e) {
    return { id: "disk", ok: false, messageVi: `Không kiểm tra được dung lượng ổ đĩa: ${(e as Error).message}`, fixVi: "Kiểm tra thư mục dữ liệu có tồn tại và truy cập được không." };
  }
}
