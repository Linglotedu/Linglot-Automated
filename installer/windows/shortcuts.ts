import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RunCommand } from "@linglot/host";

export type Shortcut = { fileName: string; url: string };

/** The three desktop shortcuts. The admin page signs the browser in from `?t=` and strips it (the `#bao-loi` anchor stays). */
export function shortcuts(port: number, token: string): Shortcut[] {
  const base = `http://127.0.0.1:${port}`;
  return [
    { fileName: "Bảng điều khiển Linglot.url", url: `${base}/?t=${token}` },
    { fileName: "Cập nhật Linglot.url", url: `${base}/bao-tri?t=${token}` },
    { fileName: "Báo lỗi cho Tri.url", url: `${base}/bao-tri?t=${token}#bao-loi` },
  ];
}

/** An Internet Shortcut file (what Windows writes for a dragged link): opens in the default browser. */
export const urlFileText = (url: string): string => `[InternetShortcut]\r\nURL=${url}\r\n`;

/** Writes (or replaces) the shortcuts in `desktop`; returns their paths, the dashboard first. */
export function writeShortcuts(desktop: string, port: number, token: string): string[] {
  return shortcuts(port, token).map((s) => {
    const file = join(desktop, s.fileName);
    writeFileSync(`${file}.tmp`, urlFileText(s.url), "utf8");
    renameSync(`${file}.tmp`, file);
    return file;
  });
}

const PS_ARGS = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "-"];
const SID = /^S-1-\d+(-\d+)+$/;

/**
 * The Desktop folder of the user with `sid`, read from that user's registry hive (loaded while they are signed in) and
 * their profile path, so it is the signed-in user's desktop even though the installer runs elevated (possibly as
 * another administrator) and even when the desktop was moved (OneDrive). The path comes back as base64 UTF-8: no
 * console code page or localized text is involved. Undefined when it cannot be resolved.
 */
export async function userDesktop(run: RunCommand, sid: string): Promise<string | undefined> {
  if (!SID.test(sid)) return undefined;
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$sid = '${sid}'`,
    "$prof = (Get-ItemProperty -LiteralPath ('Registry::HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\ProfileList\\' + $sid)).ProfileImagePath",
    "$raw = (Get-ItemProperty -LiteralPath ('Registry::HKEY_USERS\\' + $sid + '\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders')).Desktop",
    "if (-not $raw) { $raw = Join-Path $prof 'Desktop' }",
    "$path = [Environment]::ExpandEnvironmentVariables(($raw -ireplace '%USERPROFILE%', $prof.Replace('$', '$$')))",
    "if (-not (Test-Path -LiteralPath $path -PathType Container)) { exit 3 }",
    "[Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($path)))",
    "",
  ].join("\n");
  const r = await run("powershell", PS_ARGS, { input: script, timeoutMs: 30_000 });
  if (r.code !== 0) return undefined;
  const path = Buffer.from(r.stdout.trim(), "base64").toString("utf8");
  return path === "" ? undefined : path;
}
