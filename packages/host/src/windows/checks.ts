import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import type { RunCommand } from "../command.js";
import { diskCheck } from "../checks.js";
import type { HostCheck } from "../types.js";

const SUB_SLEEP = "238c9fa8-0aad-41ed-83f4-97be242c8f20";
const STANDBYIDLE = "29f6c1db-86da-48c5-9fdb-f2b67b1f44da";
const SYSTEM = "S-1-5-18";
const ADMINS = "S-1-5-32-544";
const TRUSTED_INSTALLER = "S-1-5-80-956008885-3425610827-3409883018-1302640431-2228000330";
const ALLOWED_SIDS = [SYSTEM, ADMINS, TRUSTED_INSTALLER];
const SDDL_ALIASES: Record<string, string> = {
  SY: SYSTEM, BA: ADMINS, WD: "S-1-1-0", BU: "S-1-5-32-545", AU: "S-1-5-11", AN: "S-1-5-7", IU: "S-1-5-4", BG: "S-1-5-32-546",
  LS: "S-1-5-19", NS: "S-1-5-20", CO: "S-1-3-0", OW: "S-1-3-4", PU: "S-1-5-32-547", BO: "S-1-5-32-551", SO: "S-1-5-32-549",
  AO: "S-1-5-32-548", RE: "S-1-5-32-552", RU: "S-1-5-32-554", SU: "S-1-5-6", NU: "S-1-5-2", PS: "S-1-5-10", RC: "S-1-5-12", ED: "S-1-5-9",
};
const RIGHT_MASKS: Record<string, number> = {
  CC: 0x1, DC: 0x2, LC: 0x4, SW: 0x8, RP: 0x10, WP: 0x20, DT: 0x40, LO: 0x80, CR: 0x100, SD: 0x10000, RC: 0x20000, WD: 0x40000, WO: 0x80000,
  FA: 0x1f01ff, FR: 0x120089, FW: 0x120116, FX: 0x1200a0, GA: 0x10000000, GR: 0x80000000, GW: 0x40000000, GX: 0x20000000,
};
const GENERIC_ALL = 0x10000000;
const GENERIC_WRITE = 0x40000000;
const GENERIC_READ = 0x80000000;
const WRITE_MASK = 0x2 | 0x4 | 0x10 | 0x40 | 0x100 | 0x10000 | 0x40000 | 0x80000 | GENERIC_WRITE | GENERIC_ALL;
const READ_MASK = 0x1 | GENERIC_READ | GENERIC_ALL;

/** PowerShell single-quoted literal. */
const psq = (s: string): string => `'${s.replace(/'/g, "''")}'`;

/** Fix for the data folder: SYSTEM and Administrators only, then the installing user may read what the CLIs need (M27). */
export function aclFixVi(dir: string): string {
  return [
    `Chạy trong PowerShell (Run as administrator): icacls ${psq(dir)} /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F'`,
    `Rồi cấp lại quyền đọc cho tài khoản cài đặt: icacls ${psq(win32.join(dir, "config", "admin-token"))} /grant:r "${"${env:USERNAME}"}:R" ; icacls ${psq(win32.join(dir, "logs"))} /grant:r "${"${env:USERNAME}"}:(OI)(CI)R"`,
  ].join("\n");
}

/** Sleep on AC power must be never. Locale-proof: GUIDs in, hex out; the AC value is the second to last hex number. */
export async function powerCheck(run: RunCommand): Promise<HostCheck> {
  const fix = "Chạy: powercfg /change standby-timeout-ac 0 (hoặc Cài đặt > Nguồn > Màn hình và ngủ > chọn Không bao giờ khi cắm điện).";
  const r = await run("powercfg", ["/query", "SCHEME_CURRENT", SUB_SLEEP, STANDBYIDLE], { timeoutMs: 15_000 });
  const hex = [...r.stdout.matchAll(/0x[0-9a-fA-F]{8}/g)].map((m) => Number.parseInt(m[0], 16));
  if (r.code !== 0 || hex.length < 2) {
    return { id: "power", ok: false, messageVi: "Không đọc được thiết lập ngủ của máy.", fixVi: fix };
  }
  const ac = hex[hex.length - 2] as number;
  if (ac === 0) return { id: "power", ok: true, messageVi: "Máy không tự ngủ khi cắm điện." };
  return { id: "power", ok: false, messageVi: `Máy sẽ tự ngủ sau ${Math.round(ac / 60)} phút khi cắm điện, bot sẽ ngừng chạy.`, fixVi: fix };
}

/** Access mask of an SDDL rights field: hex, or concatenated two-letter tokens. Unknown tokens count as everything (fail safe). */
export function rightsMask(rights: string): number {
  if (/^0x[0-9a-f]+$/i.test(rights)) return Number.parseInt(rights, 16);
  let mask = 0;
  for (const t of rights.match(/.{1,2}/g) ?? []) mask |= RIGHT_MASKS[t] ?? 0xffffffff;
  return mask >>> 0;
}

export type Allow = { sid: string; mask: number };

/** Allow ACEs of an SDDL string (the `icacls /save` format) with trustee aliases mapped to SIDs; an unknown alias stays an alias. */
export function parseSddlAllows(sddl: string): Allow[] {
  const out: Allow[] = [];
  for (const m of sddl.matchAll(/\(A;[^;]*;([^;]*);[^;]*;[^;]*;([^)]+)\)/g)) {
    const trustee = m[2] as string;
    out.push({ sid: SDDL_ALIASES[trustee] ?? trustee, mask: rightsMask(m[1] as string) });
  }
  return out;
}

async function saveAcl(run: RunCommand, path: string, readText: (p: string) => Promise<string>): Promise<Allow[] | undefined> {
  const scratch = await mkdtemp(join(tmpdir(), "linglot-acl-"));
  try {
    const file = join(scratch, "acl.txt");
    const r = await run("icacls", [path, "/save", file], { timeoutMs: 30_000 });
    if (r.code !== 0) return undefined;
    return parseSddlAllows(await readText(file));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** Allowlist: only SYSTEM, Administrators and TrustedInstaller may hold an ACE that grants any of `mask`. */
const strangers = (allows: Allow[], mask: number): string[] => [...new Set(allows.filter((a) => (a.mask & mask) !== 0 && !ALLOWED_SIDS.includes(a.sid)).map((a) => a.sid))];

/**
 * The data folder is for SYSTEM and Administrators (no other principal may write), and secrets.enc may not be
 * readable by anyone else (LocalMachine DPAPI lets any reader decrypt). Read from `icacls /save` (SDDL): no localized text.
 */
export async function aclCheck(
  run: RunCommand,
  dataDir: string,
  readText: (path: string) => Promise<string> = defaultReadSddl,
  exists: (path: string) => boolean = existsSync,
): Promise<HostCheck> {
  const fixVi = aclFixVi(dataDir);
  try {
    const dir = await saveAcl(run, dataDir, readText);
    if (dir === undefined) return { id: "acl", ok: false, messageVi: "Không đọc được quyền truy cập của thư mục dữ liệu.", fixVi };
    if (!dir.some((a) => a.sid === SYSTEM) || !dir.some((a) => a.sid === ADMINS)) {
      return { id: "acl", ok: false, messageVi: "Thư mục dữ liệu thiếu quyền cho SYSTEM hoặc Administrators.", fixVi };
    }
    const writers = strangers(dir, WRITE_MASK);
    if (writers.length > 0) return { id: "acl", ok: false, messageVi: `Thư mục dữ liệu cho phép tài khoản khác ghi vào (${writers.join(", ")}).`, fixVi };
    const secrets = join(dataDir, "config", "secrets.enc");
    if (exists(secrets)) {
      const acl = await saveAcl(run, secrets, readText);
      if (acl === undefined) return { id: "acl", ok: false, messageVi: "Không đọc được quyền truy cập của tệp khoá bí mật.", fixVi };
      const readers = strangers(acl, READ_MASK);
      if (readers.length > 0) {
        return { id: "acl", ok: false, messageVi: `Tệp khoá bí mật (secrets.enc) cho phép tài khoản khác đọc (${readers.join(", ")}), họ có thể giải mã khoá.`, fixVi: `Lưu lại một khoá trong Bảng điều khiển để bot tự siết quyền, hoặc chạy trong PowerShell (Run as administrator): icacls ${psq(secrets)} /inheritance:r /grant:r '*S-1-5-18:F' '*S-1-5-32-544:F'` };
      }
    }
    return { id: "acl", ok: true, messageVi: "Quyền truy cập thư mục dữ liệu đúng." };
  } catch (e) {
    return { id: "acl", ok: false, messageVi: `Không kiểm tra được quyền thư mục dữ liệu: ${(e as Error).message}`, fixVi };
  }
}

async function defaultReadSddl(path: string): Promise<string> {
  const buf = await readFile(path);
  // icacls writes UTF-16LE with a BOM.
  return buf[0] === 0xff && buf[1] === 0xfe ? buf.toString("utf16le") : buf.toString("utf8");
}

/**
 * Windows Time is trigger-start on Windows 11 (normally stopped, started by Windows when it syncs), so "stopped" is fine.
 * It only matters when the service is DISABLED (START_TYPE 4), because then the clock never syncs.
 */
export async function timeServiceCheck(run: RunCommand): Promise<HostCheck> {
  const r = await run("sc.exe", ["qc", "w32time"], { timeoutMs: 15_000 });
  const start = /START_TYPE\s*:\s*(\d+)/.exec(r.stdout)?.[1];
  if (start === undefined) return { id: "time", ok: false, messageVi: "Không đọc được cấu hình dịch vụ đồng bộ giờ Windows.", fixVi: "Chạy: sc.exe qc w32time" };
  if (start === "4") {
    return {
      id: "time",
      ok: false,
      messageVi: "Dịch vụ đồng bộ giờ Windows (Windows Time) đang bị tắt, đồng hồ có thể lệch.",
      fixVi: "Chạy trong PowerShell (Run as administrator): sc.exe config w32time start= demand ; sc.exe start w32time",
    };
  }
  return { id: "time", ok: true, messageVi: "Dịch vụ đồng bộ giờ Windows không bị tắt (Windows tự bật khi cần đồng bộ)." };
}

async function safely(id: string, fn: () => Promise<HostCheck>): Promise<HostCheck> {
  try {
    return await fn();
  } catch (e) {
    return { id, ok: false, messageVi: `Không chạy được phép kiểm tra "${id}": ${(e as Error).message}` };
  }
}

export async function windowsChecks(
  run: RunCommand,
  dataDir: string,
  statfs: (p: string) => Promise<{ bavail: number; bsize: number }>,
  readText?: (path: string) => Promise<string>,
): Promise<HostCheck[]> {
  return [
    await safely("power", () => powerCheck(run)),
    await safely("disk", () => diskCheck(dataDir, statfs)),
    await safely("acl", () => aclCheck(run, dataDir, readText)),
    await safely("time", () => timeServiceCheck(run)),
  ];
}

const SID = /^S-1-\d+(-\d+)+$/;

async function icacls(run: RunCommand, args: string[]): Promise<void> {
  const r = await run("icacls", args, { timeoutMs: 120_000 });
  if (r.code !== 0) throw new Error(`icacls failed on ${args[0] ?? "?"} (code ${r.code})`);
}

const SYSTEM_FULL = `*${SYSTEM}:(OI)(CI)F`;
const ADMINS_FULL = `*${ADMINS}:(OI)(CI)F`;

/**
 * Secures the install tree (M27), by SID so no localized name is involved; run it before anything under `root` is read
 * or written. The service runs `bin\` as LocalSystem, so: owner Administrators everywhere; `data\` SYSTEM and
 * Administrators only (inherited by everything below); the root SYSTEM and Administrators full, Users read and run
 * (inherited by `bin\`, `versions\`). Explicit ACEs below are reset so nothing planted keeps write access. The order
 * never leaves anything under `data\` readable by Users, not even for a moment: `data\` is locked before its children
 * are reset and before the root's grants change. Re-running re-applies the same state. Throws when icacls fails.
 */
export async function secureInstallTree(run: RunCommand, root: string, dataDir: string, list: (dir: string) => string[] = listNames): Promise<void> {
  await icacls(run, [root, "/setowner", `*${ADMINS}`, "/T", "/C"]);
  const dataExisted = existsSync(dataDir);
  if (dataExisted) {
    await icacls(run, [dataDir, "/inheritance:r", "/grant:r", SYSTEM_FULL, ADMINS_FULL]);
    for (const name of list(dataDir)) await icacls(run, [join(dataDir, name), "/reset", "/T", "/C"]);
  }
  await icacls(run, [root, "/inheritance:r", "/grant:r", SYSTEM_FULL, ADMINS_FULL, "*S-1-5-32-545:(OI)(CI)RX"]);
  for (const name of list(root)) if (join(root, name) !== dataDir) await icacls(run, [join(root, name), "/reset", "/T", "/C"]);
  if (!dataExisted) {
    mkdirSync(dataDir, { recursive: true });
    await icacls(run, [dataDir, "/inheritance:r", "/grant:r", SYSTEM_FULL, ADMINS_FULL]);
  }
}

/** Lets the user who installed read `config\admin-token` and `logs\` (for the command-line tools, M27). Both must exist. */
export async function grantInstallReader(run: RunCommand, dataDir: string, readerSid: string): Promise<void> {
  if (!SID.test(readerSid)) throw new Error("Not a SID");
  await icacls(run, [join(dataDir, "config", "admin-token"), "/grant:r", `*${readerSid}:R`]);
  await icacls(run, [join(dataDir, "logs"), "/grant:r", `*${readerSid}:(OI)(CI)R`]);
}

function listNames(dir: string): string[] {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
}
