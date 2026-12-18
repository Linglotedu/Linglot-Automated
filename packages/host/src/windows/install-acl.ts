import { join } from "node:path";
import type { RunCommand } from "../command.js";
import { PS_ARGS, psInput } from "../powershell.js";
import { rightsMask, SDDL_ALIASES } from "./checks.js";

/**
 * The installer's access rules, set and read as SDDL with SIDs and aliases only (no localized names, M27).
 * Root: owner Administrators, protected, SYSTEM and Administrators full, Users read and execute (inherited by bin\, versions\).
 * data\: owner Administrators, protected, SYSTEM and Administrators only (inherited by everything below).
 */
export const ROOT_SDDL = "O:BAG:SYD:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1200a9;;;BU)";
export const DATA_SDDL = "O:BAD:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)";

const SYSTEM = "S-1-5-18";
const ADMINS = "S-1-5-32-544";
const USERS = "S-1-5-32-545";
const GENERIC_READ = 0x80000000;
const GENERIC_EXECUTE = 0x20000000;
/** What Users may hold on the root: read and execute (0x1200a9) and the generic read/execute bits. */
const USERS_ALLOWED = 0x1200a9 | GENERIC_READ | GENERIC_EXECUTE;
const SID = /^S-1-\d+(-\d+)+$/;

const b64 = (s: string): string => Buffer.from(s, "utf8").toString("base64");
const pathLine = (path: string): string => `$p = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64(path)}'))`;

async function powershell(run: RunCommand, lines: string[]): Promise<{ code: number; stdout: string }> {
  return run("powershell", PS_ARGS, { input: psInput(["$ErrorActionPreference = 'Stop'", ...lines]), timeoutMs: 60_000 });
}

/** Replaces owner, group and DACL of a folder in one call (DirectoryInfo.SetAccessControl). Throws when it fails. */
export async function setDirSddl(run: RunCommand, path: string, sddl: string): Promise<void> {
  checkSddl(sddl);
  const r = await powershell(run, [
    pathLine(path),
    "$ds = New-Object System.Security.AccessControl.DirectorySecurity",
    `$ds.SetSecurityDescriptorSddlForm('${sddl}')`,
    "(Get-Item -LiteralPath $p -Force).SetAccessControl($ds)",
    "[Console]::Out.Write('SET')",
  ]);
  if (r.code !== 0 || r.stdout.trim() !== "SET") throw new Error(`Could not set the access rules of ${path} (code ${r.code})`);
}

/** The marker file's rules: owner Administrators set explicitly (an elevated token may default to the user), SYSTEM and Administrators only. */
export const MARKER_SDDL = "O:BAG:SYD:PAI(A;;FA;;;SY)(A;;FA;;;BA)";

const checkSddl = (sddl: string): void => {
  if (!/^[A-Za-z0-9:;()\-]+$/.test(sddl)) throw new Error("Unexpected SDDL");
};

/**
 * Win32 calls compiled by Add-Type in the same PowerShell process: CreateDirectoryW with a SECURITY_ATTRIBUTES built
 * from SDDL (the folder exists only with those rules), and a handle-based read of an existing folder (attributes, owner,
 * DACL from one handle opened without following a reparse point and without sharing DELETE, so it cannot be swapped
 * or renamed while it is read).
 */
const NATIVE = String.raw`
using System;
using System.Runtime.InteropServices;
public static class LinglotNative {
  [StructLayout(LayoutKind.Sequential)] public struct SA { public int nLength; public IntPtr sd; public int inherit; }
  [StructLayout(LayoutKind.Sequential)] public struct INFO {
    public uint attrs; public uint c1; public uint c2; public uint a1; public uint a2; public uint w1; public uint w2;
    public uint serial; public uint sizeHigh; public uint sizeLow; public uint links; public uint idxHigh; public uint idxLow;
  }
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string s, uint rev, out IntPtr sd, IntPtr size);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool ConvertSecurityDescriptorToStringSecurityDescriptorW(IntPtr sd, uint rev, uint info, out IntPtr s, IntPtr len);
  [DllImport("advapi32.dll")]
  static extern uint GetSecurityInfo(IntPtr h, int type, uint info, out IntPtr owner, out IntPtr group, out IntPtr dacl, out IntPtr sacl, out IntPtr sd);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CreateDirectoryW(string path, ref SA sa);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr CreateFileW(string path, uint access, uint share, IntPtr sa, uint disposition, uint flags, IntPtr template);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool GetFileInformationByHandle(IntPtr h, out INFO info);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p);

  public static int Create(string path, string sddl) {
    IntPtr sd;
    if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, out sd, IntPtr.Zero)) return -1;
    try {
      SA sa = new SA(); sa.nLength = Marshal.SizeOf(typeof(SA)); sa.sd = sd; sa.inherit = 0;
      return CreateDirectoryW(path, ref sa) ? 0 : Marshal.GetLastWin32Error();
    } finally { LocalFree(sd); }
  }

  public static string Gate(string path) {
    // FILE_READ_ATTRIBUTES | READ_CONTROL; share read and write, not delete; OPEN_EXISTING; BACKUP_SEMANTICS | OPEN_REPARSE_POINT
    IntPtr h = CreateFileW(path, 0x80 | 0x20000, 1 | 2, IntPtr.Zero, 3, 0x02000000 | 0x00200000, IntPtr.Zero);
    if (h == new IntPtr(-1)) return "GATE error=" + Marshal.GetLastWin32Error();
    try {
      INFO info;
      if (!GetFileInformationByHandle(h, out info)) return "GATE error=" + Marshal.GetLastWin32Error();
      IntPtr o, g, d, x, sd;
      uint rc = GetSecurityInfo(h, 1, 1 | 4, out o, out g, out d, out x, out sd);
      if (rc != 0) return "GATE error=" + rc;
      try {
        IntPtr str;
        if (!ConvertSecurityDescriptorToStringSecurityDescriptorW(sd, 1, 1 | 4, out str, IntPtr.Zero)) return "GATE error=" + Marshal.GetLastWin32Error();
        try { return "GATE attrs=0x" + info.attrs.ToString("x8") + " sddl=" + Marshal.PtrToStringUni(str); } finally { LocalFree(str); }
      } finally { LocalFree(sd); }
    } finally { CloseHandle(h); }
  }
}
`;

/** One line (a multi-line here-string would wait for a blank line on stdin): the C# source travels as base64. */
const addNative = `Add-Type -TypeDefinition ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64(NATIVE)}')))`;

/**
 * Creates a folder with its complete security descriptor (CreateDirectoryW + SECURITY_ATTRIBUTES from SDDL), so it never
 * exists with inherited rules. "exists" on ERROR_ALREADY_EXISTS (183): nothing is changed then.
 */
export async function createDirWithSddl(run: RunCommand, path: string, sddl: string): Promise<"created" | "exists"> {
  checkSddl(sddl);
  const r = await powershell(run, [
    pathLine(path),
    addNative,
    `$e = [LinglotNative]::Create($p, '${sddl}')`,
    "if ($e -eq 183) { exit 4 }",
    "if ($e -ne 0) { exit 5 }",
    "[Console]::Out.Write('CREATED')",
  ]);
  if (r.code === 4) return "exists";
  // Only an explicit answer counts: exit 0 with no output means the script never ran.
  if (r.code !== 0 || r.stdout.trim() !== "CREATED") throw new Error(`Could not create ${path} (code ${r.code})`);
  return "created";
}

const FILE_ATTRIBUTE_DIRECTORY = 0x10;
const FILE_ATTRIBUTE_REPARSE_POINT = 0x400;

/** Reads `GATE attrs=0x… sddl=…` and says why the folder fails the root rules, or undefined. Anything else fails closed. */
export function gateReason(stdout: string): string | undefined {
  const m = /^GATE attrs=0x([0-9a-f]{8}) sddl=(\S+)$/.exec(stdout.trim());
  if (!m) return `unreadable (${/^GATE error=\d+$/.test(stdout.trim()) ? stdout.trim().slice(5) : "no answer"})`;
  const attrs = Number.parseInt(m[1] as string, 16);
  if ((attrs & FILE_ATTRIBUTE_REPARSE_POINT) !== 0) return "reparse point (junction)";
  if ((attrs & FILE_ATTRIBUTE_DIRECTORY) === 0) return "not a folder";
  return untrustedReason(m[2], "root");
}

/**
 * The first check of an existing root: one handle, opened without following a reparse point and without sharing DELETE,
 * gives its attributes, owner and DACL. Undefined when it passes; a reason otherwise (any error fails closed).
 */
export async function rootGate(run: RunCommand, path: string): Promise<string | undefined> {
  return gateReason(await readGateLine(run, path));
}

/** The raw `GATE …` line for `path` ("" when PowerShell failed, which gateReason refuses). */
export async function readGateLine(run: RunCommand, path: string): Promise<string> {
  const r = await powershell(run, [pathLine(path), addNative, "[Console]::Out.Write([LinglotNative]::Gate($p))"]);
  return r.code === 0 ? r.stdout.trim() : "";
}

/** Creates a new file (fails if anything is there) with its security descriptor set at creation, holding `text` (ASCII). */
export async function createFileWithSddl(run: RunCommand, path: string, sddl: string, text: string): Promise<void> {
  checkSddl(sddl);
  const r = await powershell(run, [
    pathLine(path),
    "$fs = New-Object System.Security.AccessControl.FileSecurity",
    `$fs.SetSecurityDescriptorSddlForm('${sddl}')`,
    "$s = New-Object System.IO.FileStream($p, [IO.FileMode]::CreateNew, [Security.AccessControl.FileSystemRights]::Write, [IO.FileShare]::None, 4096, [IO.FileOptions]::None, $fs)",
    `$b = [Convert]::FromBase64String('${b64(text)}')`,
    "$s.Write($b, 0, $b.Length)",
    "$s.Close()",
    "[Console]::Out.Write('WROTE')",
  ]);
  if (r.code !== 0 || r.stdout.trim() !== "WROTE") throw new Error(`Could not create ${path} (code ${r.code})`);
}

/** Owner and DACL of a file or folder as SDDL (`GetSecurityDescriptorSddlForm('Owner, Access')`), or undefined. */
export async function readOwnerAccessSddl(run: RunCommand, path: string): Promise<string | undefined> {
  const r = await powershell(run, [pathLine(path), "[Console]::Out.Write((Get-Acl -LiteralPath $p).GetSecurityDescriptorSddlForm('Owner, Access'))"]);
  const sddl = r.stdout.trim();
  return r.code === 0 && sddl.startsWith("O:") ? sddl : undefined;
}

/** `complete` is false when any part of the string (an ACE, a trailing section) was not fully understood. */
export type ParsedSddl = { owner: string | undefined; protected: boolean; aces: { type: string; sid: string; mask: number }[]; complete: boolean };

const sidOf = (t: string): string => SDDL_ALIASES[t] ?? t;

/** Owner, DACL protection and ACEs of an SDDL string (aliases mapped to SIDs). */
export function parseSddl(sddl: string): ParsedSddl {
  const owner = /^O:(S-1-[0-9-]+|[A-Z]{2})/.exec(sddl)?.[1];
  const rest = owner === undefined ? sddl : sddl.slice(2 + owner.length);
  const group = /^G:(S-1-[0-9-]+|[A-Z]{2})/.exec(rest)?.[1];
  const afterGroup = group === undefined ? rest : rest.slice(2 + group.length);
  const dacl = afterGroup.startsWith("D:") ? afterGroup : "";
  const flags = /^D:([A-Z]*)/.exec(dacl)?.[1] ?? "";
  // Every ACE must be exactly (type;flags;rights;guid;guid;sid) with nothing left over: a conditional or callback ACE
  // (a seventh field, nested parentheses), a resource attribute or any other section makes the whole string incomplete.
  const body = dacl.slice(2 + flags.length);
  const ACE = /\(([A-Z]{1,2});([A-Z]*);(0x[0-9A-Fa-f]+|[A-Z]*);;;(S-1-[0-9-]+|[A-Z]{2})\)/y;
  const aces: ParsedSddl["aces"] = [];
  let at = 0;
  for (let m: RegExpExecArray | null; (ACE.lastIndex = at), (m = ACE.exec(body)) !== null; at = ACE.lastIndex) {
    aces.push({ type: m[1] as string, sid: sidOf(m[4] as string), mask: rightsMask(m[3] as string) });
  }
  const complete = owner !== undefined && dacl !== "" && at === body.length;
  return { owner: owner === undefined ? undefined : sidOf(owner), protected: flags.includes("P"), aces, complete };
}

/**
 * Why an existing install folder cannot be trusted, or undefined when it can: owner SYSTEM or Administrators, DACL
 * protected (no inheritance from C:\), only allow ACEs for SYSTEM and Administrators, plus (root only) Users read/execute.
 */
export function untrustedReason(sddl: string | undefined, kind: "root" | "data" | "owner-only"): string | undefined {
  if (sddl === undefined) return "access rules unreadable";
  const p = parseSddl(sddl);
  if (kind !== "owner-only" && !p.complete) return "access rules not fully understood";
  if (p.owner !== SYSTEM && p.owner !== ADMINS) return `owner ${p.owner ?? "?"}`;
  if (kind === "owner-only") return undefined;
  if (!p.protected) return "DACL not protected";
  for (const a of p.aces) {
    if (a.type !== "A") return `ACE type ${a.type}`;
    if (a.sid === SYSTEM || a.sid === ADMINS) continue;
    if (kind === "root" && a.sid === USERS && (a.mask & ~USERS_ALLOWED) === 0) continue;
    return `ACE for ${a.sid}`;
  }
  return undefined;
}

async function icacls(run: RunCommand, args: string[]): Promise<void> {
  const r = await run("icacls", args, { timeoutMs: 600_000 });
  if (r.code !== 0) throw new Error(`icacls failed on ${args[0] ?? "?"} (code ${r.code})`);
}

/**
 * Makes `child` and everything below it owned by Administrators and inheriting only (explicit ACEs dropped). `/L` acts on
 * a link itself, never its target (the installer refuses a tree with links before this runs).
 */
export async function resetInstallChild(run: RunCommand, child: string): Promise<void> {
  await icacls(run, [child, "/setowner", `*${ADMINS}`, "/T", "/C", "/L"]);
  await icacls(run, [child, "/reset", "/T", "/C", "/L"]);
}

/** Lets the user who installed read `config\admin-token` and `logs\` (for the command-line tools, M27). Both must exist. */
export async function grantInstallReader(run: RunCommand, dataDir: string, readerSid: string): Promise<void> {
  if (!SID.test(readerSid)) throw new Error("Not a SID");
  await icacls(run, [join(dataDir, "config", "admin-token"), "/grant:r", `*${readerSid}:R`]);
  await icacls(run, [join(dataDir, "logs"), "/grant:r", `*${readerSid}:(OI)(CI)R`]);
}
