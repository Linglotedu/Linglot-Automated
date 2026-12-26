import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Clock, DoctorLine } from "@linglot/core";
import { makeZip, type ZipEntry } from "./zip.js";

const LOG_DAYS = 3;
const LOG_RE = /^(?:bot|zalo)-(\d{4}-\d{2}-\d{2})\.log$/;
const VN_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit" });

/** `2026-12-18`, the Vietnam calendar day of `d`. */
export const vnDay = (d: Date): string => VN_DAY.format(d);

function doctorText(lines: DoctorLine[]): string {
  const tag = { ok: "[ok]  ", warn: "[chú ý]", fail: "[lỗi] " } as const;
  return lines.map((l) => `${tag[l.status]} ${l.textVi}${l.fixVi ? `\n        Việc cần làm: ${l.fixVi}` : ""}`).join("\n") + "\n";
}

/**
 * The "Báo lỗi cho Tri" zip: the last 3 days of log files, health.json and the doctor's output. Nothing else: no
 * database or message archive, no `config/` (machine.yaml, admin token), no secrets, no Zalo session.
 */
export function buildSupportZip(o: { dataDir: string; clock: Clock; version: string; doctor: DoctorLine[] }): { file: string; bytes: number; entries: string[] } {
  const now = o.clock.now();
  const days = new Set(Array.from({ length: LOG_DAYS }, (_, i) => vnDay(new Date(now.getTime() - i * 86_400_000))));
  const entries: ZipEntry[] = [];
  const logDir = join(o.dataDir, "logs");
  if (existsSync(logDir)) {
    for (const name of readdirSync(logDir).sort()) {
      const m = LOG_RE.exec(name);
      if (!m || !days.has(m[1] ?? "")) continue;
      const path = join(logDir, name);
      entries.push({ name: `logs/${name}`, data: readFileSync(path), mtime: statSync(path).mtime });
    }
  }
  const health = join(o.dataDir, "health.json");
  if (existsSync(health)) entries.push({ name: "health.json", data: readFileSync(health), mtime: statSync(health).mtime });
  entries.push({ name: "doctor.txt", data: Buffer.from(doctorText(o.doctor), "utf8"), mtime: now });
  entries.push({ name: "thong-tin.txt", data: Buffer.from(`Phiên bản: ${o.version}\nLập lúc: ${now.toISOString()}\nNhật ký: ${[...days].sort().join(", ")}\n`, "utf8"), mtime: now });

  const dir = join(o.dataDir, "support");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `linglot-bao-loi-${now.toISOString().replace(/[-:]/g, "").slice(0, 15)}.zip`);
  const zip = makeZip(entries);
  writeFileSync(file, zip);
  return { file, bytes: zip.length, entries: entries.map((e) => e.name) };
}
