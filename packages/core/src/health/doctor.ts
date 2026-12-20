import Database from "better-sqlite3";
import { existsSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { integrityCheck } from "../db/database.js";
import type { OverrideProblem } from "../settings/settings.js";
import type { Clock } from "../time/clock.js";
import { describeDriftVi, MAX_CLOCK_DRIFT_MS, measureClockDrift } from "./clock-drift.js";
import { HEARTBEAT_STALE_MS, heartbeatAgeMs, readHeartbeat } from "./heartbeat.js";
import { DB_FILE } from "./self-test.js";

export type DoctorStatus = "ok" | "warn" | "fail";
export type DoctorLine = { status: DoctorStatus; textVi: string; fixVi?: string };

export type DoctorSecrets = {
  get(name: string): Promise<string | undefined>;
  meta(name: string): Promise<{ setAt: string; expiresAt?: string; unreadable?: true } | undefined>;
};

export type DoctorDeps = {
  dataDir: string;
  clock: Pick<Clock, "now">;
  /** For the clock check; leave out to skip it (no network). */
  fetchImpl?: typeof fetch;
  /** The host layer's checks (service, disk, power, ACLs). */
  hostChecks?: () => Promise<{ ok: boolean; messageVi: string; fixVi?: string }[]>;
  secrets?: DoctorSecrets;
  /** Stored overrides that do not fit this version (from the self-test's migration on a copy). */
  settingsProblems?: () => Promise<OverrideProblem[]>;
  /** Off-site backup folder from machine.yaml: BACKUP_PASSPHRASE is then required. */
  backupCopyDir?: string;
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A nightly backup older than this means at least one night was missed. */
const BACKUP_STALE_MS = 36 * HOUR;
const TOKEN_WARN_DAYS = 30;
const AI_KEYS = ["AI_GEMINI_KEY", "AI_GROQ_KEY", "AI_OPENROUTER_KEY", "AI_DEEPSEEK_KEY", "AI_CLAUDE_KEY"];
const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const ago = (ms: number): string => (ms >= DAY ? `${Math.floor(ms / DAY)} ngày` : ms >= HOUR ? `${Math.floor(ms / HOUR)} giờ` : `${Math.max(0, Math.round(ms / 60_000))} phút`);

async function has(secrets: DoctorSecrets, name: string): Promise<boolean> {
  try {
    return Boolean(await secrets.get(name));
  } catch {
    return false;
  }
}

/** Every health check a person would otherwise do by hand. Never throws: a check that breaks reports itself. */
export async function runDoctor(d: DoctorDeps): Promise<DoctorLine[]> {
  const out: DoctorLine[] = [];
  const add = (status: DoctorStatus, textVi: string, fixVi?: string): void => {
    out.push({ status, textVi, ...(fixVi ? { fixVi } : {}) });
  };
  const guard = async (nameVi: string, fn: () => Promise<void>): Promise<void> => {
    try {
      await fn();
    } catch (err) {
      add("fail", `${nameVi}: không kiểm tra được (${msgOf(err)}).`);
    }
  };
  const now = d.clock.now();

  if (d.hostChecks) {
    await guard("Máy chủ", async () => {
      for (const c of await d.hostChecks!()) add(c.ok ? "ok" : "fail", c.messageVi, c.fixVi);
    });
  }

  await guard("Cơ sở dữ liệu", () => {
    const file = join(d.dataDir, DB_FILE);
    if (!existsSync(file)) {
      add("warn", "Chưa có cơ sở dữ liệu (bot chưa chạy lần nào trên máy này).");
      return Promise.resolve();
    }
    const db = new Database(file, { readonly: true, fileMustExist: true });
    try {
      const r = integrityCheck(db);
      if (r === "ok") add("ok", "Cơ sở dữ liệu nguyên vẹn.");
      else add("fail", `Cơ sở dữ liệu có lỗi: ${r}`, "Báo Tri; có thể khôi phục từ bản sao lưu gần nhất (Bảo trì → Khôi phục).");
    } finally {
      db.close();
    }
    return Promise.resolve();
  });

  if (d.settingsProblems) {
    await guard("Cài đặt", async () => {
      const problems = await d.settingsProblems!();
      const bad = problems.filter((p) => p.problem !== "unknown-scope" && p.problem !== "unknown-path");
      for (const p of bad) add("fail", p.messageVi, "Mở Bảng điều khiển, mục Cài đặt, phần “Cài đặt đã chỉnh riêng”: sửa lại giá trị hoặc bấm “Đặt lại” ở cài đặt đó.");
      for (const p of problems.filter((x) => x.problem === "unknown-scope" || x.problem === "unknown-path")) add("warn", p.messageVi);
      if (bad.length === 0) add("ok", "Các cài đặt riêng đều hợp lệ.");
    });
  }

  if (d.secrets) {
    const s = d.secrets;
    await guard("Khoá bí mật", async () => {
      const all = [...AI_KEYS, "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID", "SMTP_URL", "GITHUB_READ_TOKEN", "BACKUP_PASSPHRASE"];
      for (const name of all) {
        if ((await s.meta(name))?.unreadable) add("fail", `Không đọc được khoá ${name}.`, "Nhập lại khoá này ở Bảng điều khiển, mục Cài đặt, phần “Khoá và mật khẩu”.");
      }
      const ai = (await Promise.all(AI_KEYS.map((n) => has(s, n)))).some(Boolean);
      if (ai) add("ok", "Có ít nhất một khoá AI.");
      else add("warn", "Chưa có khoá AI nào: các việc cần AI sẽ chờ.", "Nhập một khoá AI ở Bảng điều khiển, mục Cài đặt, phần “Khoá và mật khẩu”.");
      if ((await has(s, "TELEGRAM_BOT_TOKEN")) && (await has(s, "TELEGRAM_CHAT_ID"))) add("ok", "Kênh báo động Telegram đã cài.");
      else add("warn", "Chưa cài kênh báo động Telegram: Tri sẽ không nhận được báo động khi bot gặp sự cố.", "Nhập TELEGRAM_BOT_TOKEN và TELEGRAM_CHAT_ID.");
      if (await has(s, "SMTP_URL")) add("ok", "Kênh báo động e-mail đã cài.");
      else add("warn", "Chưa cài e-mail báo động (SMTP_URL).");
      if (d.backupCopyDir) {
        if (await has(s, "BACKUP_PASSPHRASE")) add("ok", "Có mật khẩu cho bản sao lưu ngoài máy.");
        else add("fail", "Đã chọn thư mục sao lưu ngoài máy nhưng thiếu mật khẩu BACKUP_PASSPHRASE.", "Nhập “Mật khẩu cho bản sao lưu ngoài máy” ở Bảng điều khiển, mục Cài đặt, phần “Khoá và mật khẩu”.");
      }
      const gh = await s.meta("GITHUB_READ_TOKEN");
      if (!gh || !(await has(s, "GITHUB_READ_TOKEN"))) {
        add("warn", "Chưa có GITHUB_READ_TOKEN: bot không tự cập nhật được.", "Nhập token GitHub (chỉ đọc) cùng ngày hết hạn.");
      } else if (gh.expiresAt) {
        const left = new Date(gh.expiresAt).getTime() - now.getTime();
        if (left <= 0) add("fail", `Token GitHub đã hết hạn từ ${gh.expiresAt.slice(0, 10)}: bot không tự cập nhật được.`, "Tạo token mới và nhập lại.");
        else if (left <= TOKEN_WARN_DAYS * DAY) add("warn", `Token GitHub hết hạn sau ${Math.ceil(left / DAY)} ngày (${gh.expiresAt.slice(0, 10)}).`, "Tạo token mới trước ngày đó.");
        else add("ok", `Token GitHub còn hạn tới ${gh.expiresAt.slice(0, 10)}.`);
      } else {
        add("warn", "Token GitHub không có ngày hết hạn được ghi lại.", "Nhập lại token cùng ngày hết hạn.");
      }
    });
  }

  await guard("Nhịp tim", () => {
    const file = join(d.dataDir, "health.json");
    const age = heartbeatAgeMs(file, now);
    if (age === undefined) add("warn", "Không thấy nhịp tim của bot (bot đang không chạy?).");
    else if (age > HEARTBEAT_STALE_MS) add("fail", `Nhịp tim cuối cách đây ${ago(age)}: bot đang dừng hoặc bị treo.`, "Khởi động lại dịch vụ Linglot Assistant.");
    else add("ok", `Bot đang chạy (nhịp tim ${ago(age)} trước, trạng thái ${readHeartbeat(file)?.phase ?? "?"}).`);
    return Promise.resolve();
  });

  await guard("Sao lưu", async () => {
    const dir = join(d.dataDir, "backups");
    const names = existsSync(dir) ? (await readdir(dir)).filter((n) => /^linglot-.*\.tar\.gz$/.test(n)) : [];
    let newest = 0;
    for (const n of names) newest = Math.max(newest, (await stat(join(dir, n))).mtimeMs);
    if (newest === 0) add("warn", "Chưa có bản sao lưu nào.", "Bot tự sao lưu lúc 02:30 mỗi đêm; hoặc chạy `bot backup`.");
    else if (now.getTime() - newest > BACKUP_STALE_MS) add("fail", `Bản sao lưu mới nhất đã ${ago(now.getTime() - newest)}.`, "Kiểm tra máy có bật qua đêm không; xem nhật ký lỗi.");
    else add("ok", `Bản sao lưu mới nhất cách đây ${ago(now.getTime() - newest)}.`);
  });

  if (d.fetchImpl) {
    const r = await measureClockDrift({ fetchImpl: d.fetchImpl, clock: d.clock });
    if (!r.ok) add("warn", `Không kiểm tra được giờ máy (${r.error}).`);
    else if (Math.abs(r.driftMs) > MAX_CLOCK_DRIFT_MS) add("warn", `Đồng hồ máy ${describeDriftVi(r.driftMs)}.`, "Cài đặt Windows → Thời gian → Đồng bộ ngay.");
    else add("ok", "Đồng hồ máy đúng giờ.");
  }
  return out;
}

/** One ✓ / ! / ✗ line per check, with the fix indented under it. */
export function formatDoctor(lines: DoctorLine[]): string {
  const mark: Record<DoctorStatus, string> = { ok: "✓", warn: "!", fail: "✗" };
  return lines.map((l) => `${mark[l.status]} ${l.textVi}${l.fixVi ? `\n    → ${l.fixVi}` : ""}`).join("\n");
}
