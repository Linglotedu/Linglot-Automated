import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RunCommand } from "../command.js";
import { diskCheck } from "../checks.js";
import type { HostCheck } from "../types.js";

const SUB_SLEEP = "238c9fa8-0aad-41ed-83f4-97be242c8f20";
const STANDBYIDLE = "29f6c1db-86da-48c5-9fdb-f2b67b1f44da";
const SYSTEM = "S-1-5-18";
const ADMINS = "S-1-5-32-544";
const SDDL_ALIASES: Record<string, string> = { SY: SYSTEM, BA: ADMINS, WD: "S-1-1-0", BU: "S-1-5-32-545", AU: "S-1-5-11", AN: "S-1-5-7" };
const BROAD_GROUPS = ["S-1-1-0", "S-1-5-32-545", "S-1-5-11", "S-1-5-7"]; // Everyone, Users, Authenticated Users, Anonymous
const ICACLS_FIX = (dir: string): string =>
  `Chạy trong PowerShell (Run as administrator): icacls "${dir}" /inheritance:r /grant:r *S-1-5-18:(OI)(CI)F *S-1-5-32-544:(OI)(CI)F`;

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

const WRITE_RIGHTS = /^(FA|GA|GW|FW)/;
function grantsWrite(rights: string): boolean {
  if (/^0x/i.test(rights)) return (Number.parseInt(rights, 16) & (0x2 | 0x4 | 0x40000 | 0x80000 | 0x10000000 | 0x40000000)) !== 0;
  return rights.match(/.{2}/g)?.some((t) => WRITE_RIGHTS.test(t) || t === "WD" || t === "WO" || t === "SD" || t === "DT") ?? false;
}

/** Allowed trustees from an SDDL string (the `/save` format): `{ sid, rights }` for every allow ACE. */
export function parseSddlAllows(sddl: string): { sid: string; rights: string }[] {
  const out: { sid: string; rights: string }[] = [];
  for (const m of sddl.matchAll(/\(A;[^;]*;([^;]*);[^;]*;[^;]*;([^)]+)\)/g)) {
    const trustee = m[2] as string;
    out.push({ sid: SDDL_ALIASES[trustee] ?? trustee, rights: m[1] as string });
  }
  return out;
}

/** The data folder is for SYSTEM and Administrators; no Everyone/Users/Authenticated Users write. Read from `icacls /save` (SDDL), which has no localized text. */
export async function aclCheck(run: RunCommand, dataDir: string, readText: (path: string) => Promise<string> = defaultReadSddl): Promise<HostCheck> {
  const fixVi = ICACLS_FIX(dataDir);
  const scratch = await mkdtemp(join(tmpdir(), "linglot-acl-"));
  try {
    const file = join(scratch, "acl.txt");
    const r = await run("icacls", [dataDir, "/save", file], { timeoutMs: 30_000 });
    if (r.code !== 0) return { id: "acl", ok: false, messageVi: "Không đọc được quyền truy cập của thư mục dữ liệu.", fixVi };
    const allows = parseSddlAllows(await readText(file));
    const has = (sid: string): boolean => allows.some((a) => a.sid === sid);
    const broad = allows.some((a) => BROAD_GROUPS.includes(a.sid) && grantsWrite(a.rights));
    if (!has(SYSTEM) || !has(ADMINS)) return { id: "acl", ok: false, messageVi: "Thư mục dữ liệu thiếu quyền cho SYSTEM hoặc Administrators.", fixVi };
    if (broad) return { id: "acl", ok: false, messageVi: "Thư mục dữ liệu cho phép mọi người (Everyone/Users) ghi vào.", fixVi };
    return { id: "acl", ok: true, messageVi: "Quyền truy cập thư mục dữ liệu đúng." };
  } catch (e) {
    return { id: "acl", ok: false, messageVi: `Không kiểm tra được quyền thư mục dữ liệu: ${(e as Error).message}`, fixVi };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function defaultReadSddl(path: string): Promise<string> {
  const buf = await readFile(path);
  // icacls writes UTF-16LE with a BOM.
  return buf[0] === 0xff && buf[1] === 0xfe ? buf.toString("utf16le") : buf.toString("utf8");
}

/** Windows Time must be running so the schedule and the clock-sanity checks can trust the clock (STATE 4 = RUNNING). */
export async function timeServiceCheck(run: RunCommand): Promise<HostCheck> {
  const r = await run("sc.exe", ["query", "w32time"], { timeoutMs: 15_000 });
  const state = /STATE\s*:\s*(\d+)/.exec(r.stdout)?.[1];
  if (state === "4") return { id: "time", ok: true, messageVi: "Dịch vụ đồng bộ giờ Windows đang chạy." };
  return {
    id: "time",
    ok: false,
    messageVi: "Dịch vụ đồng bộ giờ Windows (Windows Time) không chạy, đồng hồ có thể lệch.",
    fixVi: "Chạy trong PowerShell (Run as administrator): sc.exe config w32time start= auto ; sc.exe start w32time",
  };
}

export async function windowsChecks(
  run: RunCommand,
  dataDir: string,
  statfs: (p: string) => Promise<{ bavail: number; bsize: number }>,
  readText?: (path: string) => Promise<string>,
): Promise<HostCheck[]> {
  return [await powerCheck(run), await diskCheck(dataDir, statfs), await aclCheck(run, dataDir, readText), await timeServiceCheck(run)];
}
