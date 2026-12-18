import { join } from "node:path";
import type { RunCommand } from "../command.js";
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
const PS_ARGS = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "-"];
const SID = /^S-1-\d+(-\d+)+$/;

const b64 = (s: string): string => Buffer.from(s, "utf8").toString("base64");
const pathLine = (path: string): string => `$p = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64(path)}'))`;

async function powershell(run: RunCommand, lines: string[]): Promise<{ code: number; stdout: string }> {
  return run("powershell", PS_ARGS, { input: ["$ErrorActionPreference = 'Stop'", ...lines, ""].join("\n"), timeoutMs: 60_000 });
}

/** Replaces owner, group and DACL of a folder in one call (DirectoryInfo.SetAccessControl). Throws when it fails. */
export async function setDirSddl(run: RunCommand, path: string, sddl: string): Promise<void> {
  checkSddl(sddl);
  const r = await powershell(run, [
    pathLine(path),
    "$ds = New-Object System.Security.AccessControl.DirectorySecurity",
    `$ds.SetSecurityDescriptorSddlForm('${sddl}')`,
    "(Get-Item -LiteralPath $p -Force).SetAccessControl($ds)",
  ]);
  if (r.code !== 0) throw new Error(`Could not set the access rules of ${path} (code ${r.code})`);
}

/** The marker file's rules: owner Administrators set explicitly (an elevated token may default to the user), SYSTEM and Administrators only. */
export const MARKER_SDDL = "O:BAG:SYD:PAI(A;;FA;;;SY)(A;;FA;;;BA)";

const checkSddl = (sddl: string): void => {
  if (!/^[A-Za-z0-9:;()\-]+$/.test(sddl)) throw new Error("Unexpected SDDL");
};

/**
 * Creates a folder with its complete security descriptor in the same call (`[IO.Directory]::CreateDirectory($p, $ds)`),
 * so it never exists with inherited rules. "exists" when anything is already at the path (nothing is changed then).
 * CreateDirectory itself succeeds on an existing folder, so a folder slipped in between the check and the call is
 * caught by the caller's checks afterwards (owner, rules, emptiness, links).
 */
export async function createDirWithSddl(run: RunCommand, path: string, sddl: string): Promise<"created" | "exists"> {
  checkSddl(sddl);
  const r = await powershell(run, [
    pathLine(path),
    "if (Test-Path -LiteralPath $p) { exit 4 }",
    "$ds = New-Object System.Security.AccessControl.DirectorySecurity",
    `$ds.SetSecurityDescriptorSddlForm('${sddl}')`,
    "[void][IO.Directory]::CreateDirectory($p, $ds)",
  ]);
  if (r.code === 4) return "exists";
  if (r.code !== 0) throw new Error(`Could not create ${path} (code ${r.code})`);
  return "created";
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
  ]);
  if (r.code !== 0) throw new Error(`Could not create ${path} (code ${r.code})`);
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
