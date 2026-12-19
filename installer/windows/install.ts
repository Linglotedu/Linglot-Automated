import { createHmac, randomBytes } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, release } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { MachineConfig } from "@linglot/core";
import { createDirWithSddl, createFileWithSddl, createHost, PS_ARGS, psInput, DATA_SDDL, MARKER_SDDL, rootGate, grantInstallReader, pingRemoteCheck, readOwnerAccessSddl, resetInstallChild, ROOT_SDDL, runCommand, secretShapeProblem, sendTelegramText, setDirSddl, untrustedReason, winswXml, type Host, type RunCommand, type SecretName, type ServiceInstall, type TestOutcome } from "@linglot/host";
import { githubReleaseSource, readManifest, readPointer, readReleaseRepo, sha256File, tarExtract, VERIFIED_FILE, writePointer, type Extract, type ReleaseSource } from "@linglot/launcher";
import { bilingual, consoleText } from "./console-text.js";
import { INSTALL_KEYS, parseEnvKeys, promptHidden, promptLine } from "./keys.js";
import { userDesktop, writeShortcuts } from "./shortcuts.js";

/**
 * The Windows installer (`install.mjs`, started elevated by `Cai dat Linglot.cmd` with the kit's own Node). Every step is
 * printed in Vietnamese without tone marks and in English (a legacy console cannot draw the accents; see console-text.ts,
 * which every printed line and prompt goes through), and logged with the accents to `<root>\data\logs\install.log` (never a key). The install tree is secured before
 * anything under it is read or written. Running it again repairs: files under `bin\` are refreshed with the service
 * stopped, `data\` is left as it is, the service is installed only when missing. Every Windows effect goes through `run`
 * (tests inject a fake).
 */
export type InstallIo = { print(line: string): void; promptHidden(labelVi: string): Promise<string>; ask(labelVi: string): Promise<string> };

export type InstallDeps = {
  /** `C:\Linglot`. */
  root: string;
  /** The unpacked kit: `node\node.exe`, `WinSW-x64.exe`, `install.mjs`. */
  kitDir: string;
  /** The folder the user started from (relative `--import-keys` paths); `--cwd` from the .cmd overrides it. */
  cwd: string;
  run: RunCommand;
  io: InstallIo;
  releaseSource: (getToken: () => Promise<string | undefined>, repo: string) => ReleaseSource;
  extract: Extract;
  /** `os.release()`, e.g. `10.0.26100`. */
  osRelease: () => string;
  freeBytes: (path: string) => Promise<number>;
  online: () => Promise<boolean>;
  /** The body of `GET http://127.0.0.1:<port>/api/whoami?nonce=<nonce>`, or undefined when nothing answers. */
  whoami: (port: number, nonce: string) => Promise<string | undefined>;
  sleep: (ms: number) => Promise<void>;
  nowIso: () => string;
  /** The kit's Node version (`process.versions.node`): the release must need exactly this one. */
  nodeVersion: string;
  /** Sends one Telegram message (the test of the alert keys at the end of the install). */
  telegramTest: (token: string, chatId: string, text: string) => Promise<TestOutcome>;
  /** One GET to the remote check URL. */
  remotePing: (url: string) => Promise<TestOutcome>;
  /** True when nothing listens on 127.0.0.1:`port` (it could be bound now). */
  portFree: (port: number) => Promise<boolean>;
  /**
   * Runs `handler` when the run is interrupted (Ctrl+C, Ctrl+Break, the window closed) while it is registered; returns
   * the function that unregisters it. Default: none.
   */
  onInterrupt?: (handler: () => Promise<void>) => () => void;
  /** Takes the machine-wide installer lock: its release function, or undefined when another run holds it. Default: none. */
  singleInstance?: () => Promise<(() => void) | undefined>;
};

const MIN_BUILD = 19041;
const MIN_FREE = 5 * 1024 ** 3;
const DEFAULT_PORT = 47800;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
const TOKEN = /^[0-9a-f]{64}$/;
const SHA = /^[0-9a-f]{64}$/;
/** Written by an elevated run right after it created and locked an empty root; its owner proves an administrator wrote it. */
export const ROOT_MARKER = ".linglot-root";
const SERVICE: Pick<ServiceInstall, "name" | "display"> = { name: "LinglotAssistant", display: "Linglot Assistant" };

/** A failure the user can act on, in Vietnamese and in English. */
class InstallError extends Error {
  constructor(readonly vi: string, readonly en: string) {
    super(`${vi} / ${en}`);
  }
}

type Options = { userSid?: string; importKeys?: string; cwd?: string; githubToken: boolean; elevationRefused: boolean; resetUntrustedRoot: boolean };

function parseArgs(args: string[]): Options {
  const o: Options = { githubToken: false, elevationRefused: false, resetUntrustedRoot: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    const value = (): string => {
      const v = args[++i];
      if (v === undefined || v.startsWith("--")) throw new InstallError(`Thiếu giá trị sau ${a}.`, `Missing value after ${a}.`);
      return v;
    };
    if (a === "--elevated") continue; // set by the .cmd after it elevated itself
    else if (a === "--user-sid") o.userSid = value();
    else if (a === "--cwd") o.cwd = value();
    else if (a === "--import-keys") o.importKeys = value();
    else if (a === "--github-token") o.githubToken = true;
    else if (a === "--elevation-refused") o.elevationRefused = true;
    else if (a === "--reset-untrusted-root") o.resetUntrustedRoot = true;
    else throw new InstallError(`Không hiểu tuỳ chọn "${a}". Dùng: --import-keys <tệp .env>, --github-token, --reset-untrusted-root.`, `Unknown option "${a}". Use: --import-keys <.env file>, --github-token, --reset-untrusted-root.`);
  }
  return o;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * install.log, written once `data\logs` exists after the tree is secured (lines before that are kept and flushed then).
 * Known key values of 8 characters or more are masked where they stand as a whole token.
 */
export class InstallLog {
  private file: string | undefined;
  private pending: string[] = [];
  private readonly secrets: RegExp[] = [];
  constructor(private readonly nowIso: () => string) {}
  get attached(): boolean {
    return this.file !== undefined;
  }
  hide(value: string): void {
    if (value.length >= 8) this.secrets.push(new RegExp(`(?<![A-Za-z0-9_-])${escapeRe(value)}(?![A-Za-z0-9_-])`, "g"));
  }
  attach(file: string): void {
    this.file = file;
    appendFileSync(file, this.pending.join(""), "utf8");
    this.pending = [];
  }
  line(message: string): void {
    let text = message.replace(/[\r\n]+/g, " ");
    for (const re of this.secrets) text = text.replace(re, "***");
    const entry = `${this.nowIso()} ${text}\n`;
    if (this.file === undefined) this.pending.push(entry);
    else appendFileSync(this.file, entry, "utf8");
  }
}

const atomicWrite = (to: string, text: string): void => {
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(`${to}.tmp`, text, "utf8");
  renameSync(`${to}.tmp`, to);
};

const atomicCopy = (from: string, to: string): void => {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, `${to}.tmp`);
  renameSync(`${to}.tmp`, to);
};

/** A valid admin token already in `file` (64 hex, the format packages/admin `ensureToken` reads), else undefined. */
function readAdminToken(file: string): string | undefined {
  try {
    const t = readFileSync(file, "utf8").trim();
    return TOKEN.test(t) ? t : undefined;
  } catch {
    return undefined;
  }
}

/** `adminPort` from machine.yaml (one top-level line, as the launcher reads `releaseRepo`), or 47800. */
function adminPort(dataDir: string): number {
  try {
    const m = /^adminPort:[ \t]*(\d{1,5})[ \t]*(?:#.*)?\r?$/m.exec(readFileSync(join(dataDir, "config", "machine.yaml"), "utf8"));
    const port = m ? Number(m[1]) : DEFAULT_PORT;
    return port >= 1 && port <= 65535 ? port : DEFAULT_PORT;
  } catch {
    return DEFAULT_PORT;
  }
}

/** Elevated or not, and the SID of the account the installer runs as (invariant `True`/`False`, no localized text). */
async function identity(run: RunCommand): Promise<{ admin: boolean; sid: string | undefined }> {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$id = [Security.Principal.WindowsIdentity]::GetCurrent()",
    "$admin = ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)",
    "[Console]::Out.Write(([string]$admin) + ' ' + $id.User.Value)",
    "",
  ].join("\n");
  const r = await run("powershell", PS_ARGS, { input: psInput([script]), timeoutMs: 30_000 });
  const m = /^(True|False) (S-1-[\d-]+)$/.exec(r.stdout.trim());
  return { admin: r.code === 0 && m?.[1] === "True", sid: m?.[2] };
}

const isLink = (p: string): boolean => {
  try {
    return lstatSync(p).isSymbolicLink(); // Node reports junctions and symbolic links alike
  } catch {
    return false;
  }
};

/** The first link (junction or symbolic link) at or below `dir`, found with lstat only (links are never followed). */
export function findLink(dir: string): string | undefined {
  if (isLink(dir)) return dir;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return undefined;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isSymbolicLink()) return p;
    if (e.isDirectory()) {
      const found = findLink(p);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

/**
 * Why an existing root cannot be used for a repair, or undefined. It must have been made by this installer (the marker,
 * owned by SYSTEM or Administrators), hold no link anywhere, and the root and data\ must carry exactly the protected
 * access rules the installer sets. Nothing is changed here.
 */
async function rootUntrusted(run: RunCommand, root: string, dataDir: string): Promise<string | undefined> {
  // The gate first: one handle gives attributes, owner and rules. Once the root is owned by SYSTEM or Administrators with
  // a protected DACL, no ordinary user can change, swap or rename anything inside it, so the path checks below are stable.
  const gate = await rootGate(run, root);
  if (gate !== undefined) return gate.startsWith("reparse") ? "thư mục gốc là một liên kết (junction) / the root folder is a link (junction)" : `thư mục gốc / the root folder: ${gate}`;
  const marker = join(root, ROOT_MARKER);
  if (!existsSync(marker) || isLink(marker) || !lstatSync(marker).isFile()) return "không có dấu của trình cài đặt (có thể lần cài trước bị dừng giữa chừng) / the installer marker is missing (an earlier install may have stopped halfway)";
  // One link only: a hard link to some other administrator-owned file would otherwise pass for the marker.
  if (lstatSync(marker).nlink !== 1) return "dấu của trình cài đặt có nhiều liên kết cứng / the installer marker has several hard links";
  if (untrustedReason(await readOwnerAccessSddl(run, marker), "owner-only") !== undefined) return "dấu của trình cài đặt không do quyền quản trị ghi / the installer marker was not written by an administrator";
  if (!existsSync(dataDir) || isLink(dataDir) || !lstatSync(dataDir).isDirectory()) return "thư mục data bị thiếu hoặc là một liên kết / the data folder is missing or is a link";
  const dataWhy = untrustedReason(await readOwnerAccessSddl(run, dataDir), "data");
  if (dataWhy !== undefined) return `quyền của thư mục data / data folder permissions: ${dataWhy}`;
  const link = findLink(root);
  if (link !== undefined) return `có liên kết (junction) tại / a link (junction) at ${link}`;
  return undefined;
}

function windowsBuild(osRelease: string): number {
  const [major, , build] = osRelease.split(".").map(Number);
  return major !== undefined && major >= 10 ? (build ?? 0) : 0;
}

type Release = { version: string; launcher: string; node: string };

/**
 * The version folder's facts, or undefined when it is not a complete bundle that this installer or the updater
 * verified (`VERIFIED` holds the zip's checked SHA-256). Called only after the tree is secured.
 */
function installedRelease(root: string, version: string | null): Release | undefined {
  if (version === null) return undefined;
  const dir = join(root, "versions", version);
  if (!["bot.mjs", "boot.mjs", "launcher.mjs"].every((f) => existsSync(join(dir, f)))) return undefined;
  try {
    if (!SHA.test(readFileSync(join(dir, VERIFIED_FILE), "utf8").trim())) return undefined;
    const m = readManifest(dir);
    if (m.version !== version) return undefined;
    return { version, launcher: VERSION.test(m.minLauncher) ? m.minLauncher : version, node: m.node };
  } catch {
    return undefined;
  }
}

/** Download → SHA-256 → extract into `versions\<v>.partial` → manifest → `VERIFIED` → one rename (the updater's order). Staging files are removed on failure. */
async function downloadRelease(source: ReleaseSource, root: string, extract: Extract, nodeVersion: string, log: InstallLog): Promise<Release> {
  const rel = await source.release(0);
  if (rel === null) throw new InstallError("Chưa có bản phát hành nào của Linglot trên GitHub. Báo Tri.", "There is no Linglot release on GitHub yet. Tell Tri.");
  if (!VERSION.test(rel.version)) throw new InstallError(`Tên bản "${rel.version}" không hợp lệ. Báo Tri.`, `The release name "${rel.version}" is not valid. Tell Tri.`);
  const already = installedRelease(root, rel.version);
  if (already && already.node === nodeVersion) {
    log.line(`version ${rel.version} is already on disk and verified; not downloading it again`);
    return already;
  }
  const versions = join(root, "versions");
  const part = join(versions, `${rel.version}.zip.part`);
  const partial = join(versions, `${rel.version}.partial`);
  const cleanup = (): void => {
    rmSync(part, { force: true });
    rmSync(partial, { recursive: true, force: true });
  };
  cleanup();
  try {
    log.line(`downloading ${rel.version} (build ${rel.build})`);
    await source.download(rel.assetUrl, part);
    const expected = /\b[a-f0-9]{64}\b/i.exec(await source.fetchText(rel.shaUrl))?.[0]?.toLowerCase();
    if (!expected) throw new InstallError("Không đọc được mã kiểm tra SHA-256 của bản tải về.", "Could not read the SHA-256 checksum of the download.");
    if ((await sha256File(part)) !== expected) throw new InstallError("Mã kiểm tra SHA-256 không khớp: bản tải về bị hỏng hoặc bị thay đổi. Chạy lại trình cài đặt.", "The SHA-256 checksum does not match: the download is damaged or was changed. Run the installer again.");
    await extract(part, partial);
    rmSync(part, { force: true });
    const m = readManifest(partial);
    if (m.version !== rel.version || m.build !== rel.build) throw new InstallError(`Bản tải về ghi ${m.version} (build ${m.build}), không phải ${rel.version}. Báo Tri.`, `The download says ${m.version} (build ${m.build}), not ${rel.version}. Tell Tri.`);
    if (m.node !== nodeVersion) throw new InstallError(`Bản ${rel.version} cần Node ${m.node} nhưng bộ cài này có Node ${nodeVersion}: hãy tải bộ cài Linglot-CaiDat.zip mới nhất.`, `Version ${rel.version} needs Node ${m.node} but this kit has Node ${nodeVersion}: download the newest Linglot-CaiDat.zip.`);
    for (const f of ["bot.mjs", "boot.mjs", "launcher.mjs"]) if (!existsSync(join(partial, f))) throw new InstallError(`Bản tải về thiếu tệp ${f}. Báo Tri.`, `The download is missing the file ${f}. Tell Tri.`);
    writeFileSync(join(partial, VERIFIED_FILE), `${expected}\n`, "utf8");
    const dir = join(versions, rel.version);
    rmSync(dir, { recursive: true, force: true }); // an unverified or incomplete leftover
    renameSync(partial, dir);
    log.line(`version ${rel.version} verified and unpacked`);
    return { version: rel.version, launcher: VERSION.test(m.minLauncher) ? m.minLauncher : rel.version, node: m.node };
  } catch (err) {
    cleanup();
    throw err;
  }
}

/** Stops the service (unless it is already stopping) and waits (up to a minute) until it no longer runs, so files under `bin\` can be replaced. */
async function stopService(host: Host, running: boolean, sleep: (ms: number) => Promise<void>): Promise<void> {
  if (running) await host.service.stop();
  for (let i = 0; i < 30; i++) {
    const s = await host.service.status();
    if (s === "stopped" || s === "missing") return;
    await sleep(2_000);
  }
  throw new InstallError("Không dừng được dịch vụ Linglot để làm mới tệp. Khởi động lại máy rồi chạy lại trình cài đặt.", "Could not stop the Linglot service to refresh the files. Restart the computer and run the installer again.");
}

/** HMAC-SHA256(token, nonce) hex: what packages/admin `whoamiProof` answers on `/api/whoami`. */
export const whoamiExpected = (token: string, nonce: string): string => createHmac("sha256", token).update(nonce).digest("hex");

const NEXT_STEPS = [
  "",
  "Việc tiếp theo: đăng nhập Zalo cho bot (trình cài đặt không làm việc này). / Next: sign the bot in to Zalo (the installer does not do this).",
  "  1. Mở “Bảng điều khiển Linglot” trên màn hình nền (trang có thể đã tự mở).",
  "     Open “Bảng điều khiển Linglot” (the Linglot dashboard) on the desktop (the page may have opened by itself).",
  "  2. Chọn mục “Zalo”. Khi bot chưa đăng nhập, trang hiện mã QR và tự tải lại mỗi 5 giây.",
  "     Choose the “Zalo” section. While the bot is not signed in, the page shows a QR code and reloads every 5 seconds.",
  "  3. Mở Zalo trên điện thoại của tài khoản Linglot, quét mã QR và bấm xác nhận đăng nhập.",
  "     Open Zalo on the phone of the Linglot account, scan the QR code and confirm the sign-in.",
  "Khoá chưa nhập lúc cài có thể nhập sau ở mục “Cài đặt” của Bảng điều khiển.",
  "Keys not entered during the install can be entered later in the dashboard, section “Cài đặt” (Settings).",
];

/**
 * Makes the root safe before anything under it is read. A root this run creates (non-recursive mkdir: an existing one is
 * never taken for new) gets its complete protected access rules and owner in one call, must still be empty, and gets
 * data\ locked before anything is written. An existing root is used only when rootUntrusted finds nothing; then the same
 * rules are applied again and every child is reset (owner Administrators, explicit ACEs dropped). Otherwise it is refused;
 * with --reset-untrusted-root and a typed confirmation it is renamed aside (never deleted) and a fresh root is made.
 */
async function secureRoot(deps: InstallDeps, o: Options, dataDir: string, log: InstallLog): Promise<void> {
  const root = deps.root;
  // C:\ on a real machine, never the root itself. Node on Windows refuses mkdir on a drive root even with recursive
  // (EPERM), so only a missing parent is created.
  if (!existsSync(dirname(root))) mkdirSync(dirname(root), { recursive: true });
  if ((await createDirWithSddl(deps.run, root, ROOT_SDDL)) === "created") {
    // Created with its rules in one call; prove nothing slipped in between the existence check and the creation.
    const fresh = async (path: string, kind: "root" | "data"): Promise<string | undefined> => {
      try {
        if (isLink(path) || !lstatSync(path).isDirectory()) return "là một liên kết (junction) / is a link (junction)";
      } catch {
        return "không đọc được thư mục / cannot read the folder";
      }
      return untrustedReason(await readOwnerAccessSddl(deps.run, path), kind);
    };
    const empty = (): string | undefined => {
      try {
        return readdirSync(root).length > 0 ? "không trống / not empty" : undefined;
      } catch {
        return "không đọc được thư mục / cannot read the folder";
      }
    };
    const rootWhy = (await fresh(root, "root")) ?? empty();
    if (rootWhy !== undefined) throw new InstallError(`Thư mục ${root} vừa tạo không an toàn (${rootWhy}). Chưa cài gì. Hãy báo Tri.`, `The folder ${root} just created is not safe (${rootWhy}). Nothing was installed. Tell Tri.`);
    if ((await createDirWithSddl(deps.run, dataDir, DATA_SDDL)) !== "created") throw new InstallError(`Thư mục ${dataDir} đã có sẵn trong thư mục vừa tạo. Chưa cài gì. Hãy báo Tri.`, `The folder ${dataDir} already exists inside the folder just created. Nothing was installed. Tell Tri.`);
    const dataWhy = await fresh(dataDir, "data");
    if (dataWhy !== undefined) throw new InstallError(`Thư mục ${dataDir} vừa tạo không an toàn (${dataWhy}). Chưa cài gì. Hãy báo Tri.`, `The folder ${dataDir} just created is not safe (${dataWhy}). Nothing was installed. Tell Tri.`);
    // Last: a fresh root whose run stopped before this point never counts as trusted later.
    await createFileWithSddl(deps.run, join(root, ROOT_MARKER), MARKER_SDDL, `${deps.nowIso()}\n`);
    log.line("new install root created and locked");
    return;
  }
  const why = await rootUntrusted(deps.run, root, dataDir);
  if (why !== undefined) {
    log.line(`existing root refused: ${why}`);
    if (!o.resetUntrustedRoot) {
      throw new InstallError(`Thư mục ${root} có sẵn nhưng không an toàn để dùng (${why}). Không thay đổi gì. Hãy báo Tri.`, `The folder ${root} exists but is not safe to use (${why}). Nothing was changed. Tell Tri.`);
    }
    const aside = `${root}.untrusted-${deps.nowIso().replace(/[^0-9]/g, "").slice(0, 14)}`;
    const typed = await deps.io.ask(`${bilingual(`Đổi tên thư mục ${root} thành ${aside} rồi cài mới? Gõ DOI TEN để đồng ý`, `Rename the folder ${root} to ${aside} and install fresh? Type DOI TEN to agree`).join("\n")}`);
    if (typed.trim().toUpperCase() !== "DOI TEN") throw new InstallError("Không đổi tên thư mục. Chưa cài gì.", "The folder was not renamed. Nothing was installed.");
    try {
      renameSync(root, aside);
    } catch {
      throw new InstallError(`Không đổi tên được ${root} (có thể đang được dùng). Khởi động lại máy rồi chạy lại.`, `Could not rename ${root} (it may be in use). Restart the computer and run again.`);
    }
    log.line(`untrusted root renamed to ${aside}`);
    for (const l of bilingual(`  Đã đổi tên thư mục cũ thành ${aside} (không xoá gì).`, `The old folder was renamed to ${aside} (nothing deleted).`)) deps.io.print(l);
    return secureRoot(deps, { ...o, resetUntrustedRoot: false }, dataDir, log);
  }
  await setDirSddl(deps.run, root, ROOT_SDDL);
  await setDirSddl(deps.run, dataDir, DATA_SDDL);
  for (const name of readdirSync(dataDir)) await resetInstallChild(deps.run, join(dataDir, name));
  // Case-insensitive: Windows paths are, so a folder named DATA is data\ and keeps its own lock.
  for (const name of readdirSync(root)) if (name.toLowerCase() !== "data") await resetInstallChild(deps.run, join(root, name));
  const link = findLink(root);
  if (link !== undefined) throw new InstallError(`Có liên kết (junction) lạ tại ${link}. Dừng cài đặt. Báo Tri.`, `There is an unexpected link (junction) at ${link}. The install stopped. Tell Tri.`);
  log.line("existing install root checked and locked again");
}

/** Checks the root again (owner, rules, marker, no links) before a step that writes something sensitive; throws when it fails. */
async function assertStillTrusted(deps: InstallDeps, dataDir: string, log: InstallLog, beforeWhat: string): Promise<void> {
  const why = await rootUntrusted(deps.run, deps.root, dataDir);
  if (why === undefined) return;
  log.line(`root no longer trusted before ${beforeWhat}: ${why}`);
  throw new InstallError(`Thư mục ${deps.root} đã bị thay đổi trong lúc cài (${why}). Dừng lại. Hãy báo Tri.`, `The folder ${deps.root} was changed during the install (${why}). Stopped. Tell Tri.`);
}

/** Runs the installer; resolves with the process exit code (0 done, 1 stopped with a Vietnamese reason). */
export async function runInstall(args: string[], realDeps: InstallDeps): Promise<number> {
  // The one choke point: every line and every prompt reaches the console through consoleText (no tone marks).
  const deps: InstallDeps = {
    ...realDeps,
    io: {
      print: (line) => realDeps.io.print(consoleText(line)),
      promptHidden: (label) => realDeps.io.promptHidden(consoleText(label)),
      ask: (label) => realDeps.io.ask(consoleText(label)),
    },
  };
  const log = new InstallLog(deps.nowIso);
  /** Prints a Vietnamese line with its English twin (one line when short, else two) and logs it once, with the accents. */
  const say = (vi: string, en?: string): void => {
    if (en === undefined) {
      deps.io.print(vi);
      log.line(vi);
      return;
    }
    for (const l of bilingual(vi, en)) deps.io.print(l);
    log.line(`${vi.trim()} / ${en.trim()}`);
  };
  const dataDir = join(deps.root, "data");
  let host: Host | undefined;
  let stoppedService = false;
  let releaseLock: (() => void) | undefined;
  let unregisterInterrupt: (() => void) | undefined;
  try {
    const o = parseArgs(args);
    if (o.elevationRefused) {
      say("Cần quyền quản trị (Administrator) để cài đặt Linglot. Hãy bấm đúp lại tệp “Cai dat Linglot.cmd” và chọn “Có” (Yes) khi Windows hỏi.", "Linglot needs administrator rights to install. Double-click “Cai dat Linglot.cmd” again and choose “Yes” when Windows asks.");
      return 1;
    }
    if (deps.singleInstance) {
      const release = await deps.singleInstance();
      if (release === undefined) {
        say("Trình cài đặt đang chạy ở một cửa sổ khác; hãy dùng cửa sổ đó. Cửa sổ này không thay đổi gì.", "The installer is already running in another window; use that one. This window changed nothing.");
        return 0;
      }
      releaseLock = release;
    }
    log.line(`installer started (node ${deps.nodeVersion}, args: ${args.filter((a) => a.startsWith("--")).join(" ")})`);

    // 1. Checks, before anything is changed.
    say("[1/9] Kiểm tra máy…", "Checking the computer...");
    const who = await identity(deps.run);
    if (!who.admin) throw new InstallError("Trình cài đặt cần chạy với quyền quản trị (Administrator). Hãy bấm đúp tệp “Cai dat Linglot.cmd”.", "The installer must run with administrator rights. Double-click “Cai dat Linglot.cmd”.");
    const build = windowsBuild(deps.osRelease());
    if (build < MIN_BUILD) throw new InstallError(`Cần Windows 10 bản 2004 (build ${MIN_BUILD}) trở lên; máy này là build ${build}. Hãy cập nhật Windows trước.`, `Windows 10 version 2004 (build ${MIN_BUILD}) or newer is needed; this computer is build ${build}. Update Windows first.`);
    const free = await deps.freeBytes(deps.root);
    if (free < MIN_FREE) throw new InstallError(`Ổ đĩa chỉ còn ${(free / 1024 ** 3).toFixed(1)} GB trống; cần ít nhất 5 GB.`, `The disk has only ${(free / 1024 ** 3).toFixed(1)} GB free; at least 5 GB is needed.`);
    let envKeys = new Map<SecretName, string>();
    if (o.importKeys !== undefined) {
      const file = resolve(o.cwd ?? deps.cwd, o.importKeys);
      try {
        envKeys = parseEnvKeys(readFileSync(file, "utf8"));
      } catch {
        throw new InstallError(`Không đọc được tệp khoá ${file}.`, `Could not read the key file ${file}.`);
      }
      o.importKeys = file;
      for (const v of envKeys.values()) log.hide(v);
    }
    const online = await deps.online();
    if (!online && !existsSync(deps.root)) throw new InstallError("Máy chưa vào được Internet (không mở được GitHub). Kiểm tra mạng rồi chạy lại.", "The computer cannot reach the Internet (GitHub does not open). Check the network and run again.");

    // 2. Secure the install tree first (owner Administrators, data\ for SYSTEM and Administrators only), then folders.
    say("[2/9] Tạo thư mục và khoá quyền truy cập…", "Creating folders and locking access...");
    const tokenFile = join(dataDir, "config", "admin-token");
    await secureRoot(deps, o, dataDir, log);
    for (const d of [join(deps.root, "bin"), join(deps.root, "versions"), join(dataDir, "config"), join(dataDir, "logs")]) mkdirSync(d, { recursive: true });
    log.attach(join(dataDir, "logs", "install.log"));
    log.line("install tree secured");

    // Only now is anything under the root read.
    const current = installedRelease(deps.root, readPointer(deps.root));
    const repair = current !== undefined || existsSync(join(deps.root, "bin", "launcher", "boot.mjs"));
    if (!online && current === undefined) throw new InstallError("Máy chưa vào được Internet (không mở được GitHub) và cần tải bản Linglot. Kiểm tra mạng rồi chạy lại.", "The computer cannot reach the Internet (GitHub does not open) and Linglot must be downloaded. Check the network and run again.");
    if (repair) say("  Đã có Linglot trên máy: chạy ở chế độ sửa chữa, dữ liệu giữ nguyên.", "Linglot is already here: repair mode, your data is kept.");
    else say("  Máy đạt yêu cầu.", "The computer meets the requirements.");
    if (!online) say("  Chưa vào được Internet; vẫn sửa chữa được vì không cần tải gì.", "No Internet; repair still works because nothing needs downloading.");

    // 3. Keys, stored with DPAPI by the host's secret store (values go to PowerShell on stdin only).
    say("[3/9] Khoá bí mật…", "Secret keys...");
    await assertStillTrusted(deps, dataDir, log, "storing keys");
    const cfg: MachineConfig = { host: "windows-service", adminPort: adminPort(dataDir), testMode: false, testAllowList: [], releaseRepo: readReleaseRepo(dataDir), admins: [], dataDir };
    const h = createHost(cfg, deps.root, { run: deps.run, nowIso: deps.nowIso, warn: (m) => log.line(`secret store: ${m}`) });
    host = h;
    for (const [name, value] of envKeys) {
      const bad = secretShapeProblem(name, value);
      if (bad !== undefined) {
        envKeys.delete(name);
        log.line(`${name} in the .env file has the wrong shape; not imported`);
        say(`  ${name}: ${bad.vi}`, bad.en);
        continue;
      }
      await h.secrets.set(name, value);
    }
    if (o.importKeys !== undefined) {
      log.line(`imported from a .env file: ${[...envKeys.keys()].join(", ") || "(none)"}`);
      say(`  Đã lưu ${envKeys.size} khoá từ tệp ${o.importKeys}.`, `Saved ${envKeys.size} keys from the file ${o.importKeys}.`);
      say(`  QUAN TRỌNG: tệp đó chứa khoá ở dạng chữ thường. Hãy xoá tệp ${o.importKeys} ngay sau khi cài xong (và dọn cả Thùng rác).`, `IMPORTANT: that file holds the keys as plain text. Delete ${o.importKeys} as soon as the install is done (and empty the Recycle Bin).`);
    }
    const stored = new Set(await h.secrets.list());
    let githubToken: string | undefined;
    const ask = async (name: SecretName, labelVi: string, labelEn: string): Promise<string | undefined> => {
      const keep = stored.has(name) ? "đã có, Enter để giữ nguyên / already set, Enter keeps it" : "Enter để bỏ qua / Enter to skip";
      for (;;) {
        const value = await deps.io.promptHidden(`  ${labelVi} / ${labelEn}\n  (${keep}; chữ không hiện khi gõ / nothing shows as you type)`);
        if (value === "") {
          log.line(`${name}: ${stored.has(name) ? "kept" : "skipped"}`);
          if (stored.has(name)) say("  Giữ nguyên khoá đã có.", "Kept the stored key.");
          else say("  Bỏ qua: chưa lưu khoá này.", "Skipped: this key was not saved.");
          return undefined;
        }
        // A key pasted into the wrong prompt is refused here, before it is stored.
        const bad = secretShapeProblem(name, value);
        if (bad !== undefined) {
          log.line(`${name}: refused, wrong shape`);
          say(`  ${bad.vi}`, bad.en);
          continue;
        }
        log.hide(value);
        await h.secrets.set(name, value);
        log.line(`stored ${name}`);
        say("  Đã lưu.", "Saved.");
        return value;
      }
    };
    for (const k of INSTALL_KEYS) if (!envKeys.has(k.name)) await ask(k.name, k.labelVi, k.labelEn);
    if (o.githubToken) githubToken = await ask("GITHUB_READ_TOKEN", "Token GitHub chỉ đọc", "Read-only GitHub token");

    // 4. The bot itself: keep a verified installed version (updates go through “Cập nhật Linglot”), else download the newest.
    say("[4/9] Tải bản Linglot mới nhất…", "Downloading the newest Linglot...");
    let rel: Release;
    if (current !== undefined) {
      rel = current;
      say(`  Giữ bản đang có ${current.version}; cập nhật bằng “Cập nhật Linglot”.`, `Keeping the installed version ${current.version}; update with “Cập nhật Linglot” (Update Linglot).`);
    } else {
      const getToken = async (): Promise<string | undefined> => githubToken ?? (await h.secrets.get("GITHUB_READ_TOKEN"));
      rel = await downloadRelease(deps.releaseSource(getToken, cfg.releaseRepo), deps.root, deps.extract, deps.nodeVersion, log);
      writePointer(deps.root, rel.version);
      say(`  Đã tải và kiểm tra bản ${rel.version}.`, `Downloaded and verified version ${rel.version}.`);
    }

    // 5. Files under bin\ (the service is stopped first so nothing is in use).
    say("[5/9] Chép chương trình…", "Copying the program...");
    const status = await h.service.status();
    if (status === "unknown") throw new InstallError("Không đọc được trạng thái dịch vụ Linglot. Khởi động lại máy rồi chạy lại trình cài đặt.", "Could not read the state of the Linglot service. Restart the computer and run the installer again.");
    if (status === "running" || status === "stopping") {
      say("  Bot tạm dừng trong lúc chép tệp. ĐỪNG ĐÓNG CỬA SỔ NÀY cho tới khi cài xong.", "The bot pauses while files are copied. DO NOT CLOSE THIS WINDOW until the install has finished.");
      // If the run dies anyway (window closed, power to the console lost), Windows starts the service again by itself.
      await scheduleRestart(deps.run, log);
      unregisterInterrupt = deps.onInterrupt?.(async () => {
        log.line("interrupted while the service was stopped; starting it again");
        await h.service.start();
      });
      stoppedService = true;
      await stopService(h, status === "running", deps.sleep);
    }
    await assertStillTrusted(deps, dataDir, log, "copying program files");
    const bin = join(deps.root, "bin");
    const versionDir = join(deps.root, "versions", rel.version);
    if (rel.node === deps.nodeVersion || !existsSync(join(bin, "node", "node.exe"))) atomicCopy(join(deps.kitDir, "node", "node.exe"), join(bin, "node", "node.exe"));
    else say(`  Giữ Node đang có (bản ${rel.version} cần Node ${rel.node}, bộ cài có Node ${deps.nodeVersion}).`, `Keeping the installed Node (version ${rel.version} needs Node ${rel.node}, the kit has Node ${deps.nodeVersion}).`);
    atomicCopy(join(versionDir, "boot.mjs"), join(bin, "launcher", "boot.mjs"));
    const launcherPointer = join(bin, "launcher", "current.txt");
    const launcherNow = readPointer(join(bin, "launcher"), launcherPointer);
    if (launcherNow === null || !existsSync(join(bin, "launcher", launcherNow, "launcher.mjs"))) {
      atomicCopy(join(versionDir, "launcher.mjs"), join(bin, "launcher", rel.launcher, "launcher.mjs"));
      writePointer(join(bin, "launcher"), rel.launcher, undefined, launcherPointer);
    }
    atomicCopy(join(deps.kitDir, "WinSW-x64.exe"), join(bin, "service", `${SERVICE.name}.exe`));
    log.line(`files under bin refreshed (version ${rel.version})`);

    // 6. Machine settings and the admin token (kept when valid: the tree was made and locked by this installer).
    say("[6/9] Cấu hình máy…", "Configuring the computer...");
    const machineYaml = join(dataDir, "config", "machine.yaml");
    // A missing or emptied file (a power cut during a save), or one without the service host line, is repaired; the
    // bot refuses to start on an installed computer without it.
    const yamlText = existsSync(machineYaml) ? readFileSync(machineYaml, "utf8") : "";
    if (!/^host:\s*windows-service\s*$/m.test(yamlText)) {
      const rest = yamlText.split(/\r?\n/).filter((l) => !/^host\s*:/.test(l)).join("\n").trim();
      atomicWrite(machineYaml, `host: windows-service\n${rest === "" ? "" : `${rest}\n`}`);
      log.line("machine.yaml host line written");
    }
    // The admin page's port: when another program holds it (the bot is stopped or not installed yet, so it is not
    // ours), the next free one is written to machine.yaml before the service starts.
    let port = adminPort(dataDir);
    if (!(await deps.portFree(port))) {
      let next: number | undefined;
      for (let p = port + 1; p <= port + 20 && p <= 65535; p++) {
        if (await deps.portFree(p)) {
          next = p;
          break;
        }
      }
      if (next === undefined) throw new InstallError(`Cổng ${port} và 20 cổng sau nó đều đang bị chương trình khác giữ, nên Bảng điều khiển không mở được. Khởi động lại máy rồi chạy lại trình cài đặt; nếu vẫn vậy, báo Tri.`, `Port ${port} and the 20 after it are all held by other programs, so the dashboard cannot open. Restart the computer and run the installer again; if it still happens, tell Tri.`);
      const text = readFileSync(machineYaml, "utf8").split(/\r?\n/).filter((l) => !/^adminPort\s*:/.test(l)).join("\n").trim();
      atomicWrite(machineYaml, `${text}\nadminPort: ${next}\n`);
      log.line(`port ${port} is held by another program; admin page moved to ${next}`);
      say(`  Cổng ${port} đang do chương trình khác giữ; Bảng điều khiển dùng cổng ${next}.`, `Port ${port} is held by another program; the dashboard uses port ${next}.`);
      port = next;
    }
    await assertStillTrusted(deps, dataDir, log, "writing the admin token");
    let token = readAdminToken(tokenFile);
    if (token === undefined) {
      token = randomBytes(32).toString("hex");
      atomicWrite(tokenFile, `${token}\n`);
      log.line("admin token created");
    }
    log.hide(token);

    // 7. The user who installed may read the admin token and the logs (M27).
    say("[7/9] Cấp quyền đọc cho tài khoản cài đặt…", "Giving the installing account read access...");
    const userSid = o.userSid ?? who.sid;
    if (userSid !== undefined) await grantInstallReader(deps.run, dataDir, userSid);

    // 8. The service: bin\node\node.exe bin\launcher\boot.mjs, installed only when missing; and no sleep on AC power.
    say("[8/9] Cài và chạy dịch vụ Linglot…", "Installing and starting the Linglot service...");
    await assertStillTrusted(deps, dataDir, log, "installing and starting the service");
    const service: ServiceInstall = { ...SERVICE, exe: join(bin, "node", "node.exe"), args: [join(bin, "launcher", "boot.mjs")] };
    if (status === "missing") {
      await h.service.install(service);
      log.line("service installed");
    } else {
      atomicWrite(join(bin, "service", `${SERVICE.name}.xml`), winswXml(service));
    }
    const startedAt = Date.parse(deps.nowIso());
    await h.service.start();
    stoppedService = false;
    unregisterInterrupt?.();
    unregisterInterrupt = undefined;
    await removeScheduledRestart(deps.run, log);
    log.line("service started");
    const power = await deps.run("powercfg", ["/change", "standby-timeout-ac", "0"], { timeoutMs: 30_000 });
    if (power.code !== 0) say("  Chưa tắt được chế độ ngủ khi cắm điện; hãy chỉnh trong Cài đặt > Nguồn > Không bao giờ.", "Could not turn off sleep on AC power; set it in Settings > Power > Never.");

    // 9. Wait for the bot, then the shortcuts on the signed-in user's desktop, and the dashboard once the page proves
    // it holds our token. A start-up failure the bot wrote to health.json is shown here, where someone is watching.
    say("[9/9] Chờ bot khởi động và tạo biểu tượng trên màn hình nền…", "Waiting for the bot to start and making the desktop icons...");
    say("  Đang chờ bot khởi động (có thể mất vài phút)…", "Waiting for the bot to start (this can take a few minutes)...");
    const nonce = randomBytes(16).toString("hex");
    let answer: string | undefined;
    let failed: { vi: string; en: string } | undefined;
    for (let i = 0; i < 30; i++) {
      answer = await deps.whoami(port, nonce);
      if (answer !== undefined) break;
      failed = failedHeartbeat(dataDir, startedAt) ?? failed;
      if (failed !== undefined) break;
      await deps.sleep(3_000);
    }
    if (failed !== undefined) {
      log.line(`the bot could not start: ${failed.en}`);
      say("  Bot không khởi động được. Lý do:", "The bot could not start. Reason:");
      say(`  ${failed.vi}`);
      say(`  ${failed.en}`);
      throw new InstallError("bot không khởi động được (lý do ở trên). Chụp màn hình cửa sổ này gửi Tri.", "the bot could not start (reason above). Send Tri a screenshot of this window.");
    }
    const ours = answer !== undefined && answer.trim() === whoamiExpected(token, nonce);
    if (answer !== undefined && !ours) {
      // Another program answers on our port: no shortcut may carry the token to it.
      log.line(`port ${port} answered but not with this machine's admin token; no shortcuts written, browser not opened`);
      say(`  CẢNH BÁO: cổng ${port} đang do một chương trình khác giữ, không phải Linglot. Chưa tạo biểu tượng và chưa mở trang. Báo Tri.`, `WARNING: port ${port} is held by another program, not Linglot. No icons were made and the page was not opened. Tell Tri.`);
    } else {
      const fallback = join(homedir(), "Desktop");
      const desktop = (userSid !== undefined ? await userDesktop(deps.run, userSid) : undefined) ?? (existsSync(fallback) ? fallback : undefined);
      if (desktop === undefined) {
        say("  Không tìm thấy màn hình nền nên chưa tạo được biểu tượng. Báo Tri.", "The desktop folder was not found, so no icons were made. Tell Tri.");
      } else {
        const [dashboard] = writeShortcuts(desktop, port, token);
        log.line("shortcuts written");
        // explorer.exe hands the file to the signed-in user's browser (not elevated); the token never is on a command line.
        if (ours && dashboard !== undefined) await deps.run("explorer.exe", [dashboard], { timeoutMs: 30_000 });
      }
    }
    await checkAlertKeys(h, deps, say);
    if (!ours) {
      // Files and service are in place, but the bot has not proved it runs: never an unqualified "done".
      say("Đã cài tệp và dịch vụ, nhưng bot chưa trả lời. Vài phút nữa hãy bấm đúp “Bảng điều khiển Linglot” trên màn hình nền; nếu trang vẫn không mở, chụp màn hình cửa sổ này gửi Tri.", "Files and service are installed, but the bot has not answered yet. In a few minutes double-click “Bảng điều khiển Linglot” on the desktop; if the page still does not open, send Tri a screenshot of this window.");
      log.line("install finished; the bot has not answered yet");
      return 0;
    }
    say("Cài đặt xong.", "The install is finished.");
    for (const l of NEXT_STEPS) deps.io.print(l);
    log.line("install finished");
    return 0;
  } catch (err) {
    const known = err instanceof InstallError;
    const msg = err instanceof Error ? err.message : String(err);
    log.line(`install stopped: ${known ? msg : `${err instanceof Error ? err.name : "error"}: ${msg}`}`);
    deps.io.print("");
    deps.io.print("Cài đặt chưa xong. / The install did not finish.");
    if (err instanceof InstallError) {
      deps.io.print(`  ${err.vi}`);
      deps.io.print(`  ${err.en}`);
    } else {
      deps.io.print(`  Lỗi không mong đợi / Unexpected error: ${msg}`);
    }
    if (stoppedService && host !== undefined) {
      // A repair stopped the bot: bring it back on whatever is on disk rather than leave it down.
      try {
        await host.service.start();
        await removeScheduledRestart(deps.run, log);
        log.line("service started again after the failure");
        say("Đã chạy lại dịch vụ Linglot như trước.", "The Linglot service was started again as before.");
      } catch {
        log.line("service could not be started again after the failure");
        say("Chưa chạy lại được dịch vụ Linglot; khởi động lại máy sẽ chạy lại dịch vụ.", "The Linglot service could not be started again; restarting the computer will start it.");
      }
    }
    if (log.attached) say(`Có thể chạy lại tệp cài đặt bất cứ lúc nào. Nếu vẫn lỗi, gửi Tri tệp ${join(dataDir, "logs", "install.log")}.`, `You can run the installer again at any time. If it still fails, send Tri the file ${join(dataDir, "logs", "install.log")}.`);
    else say("Có thể chạy lại tệp cài đặt bất cứ lúc nào.", "You can run the installer again at any time.");
    return 1;
  } finally {
    unregisterInterrupt?.();
    releaseLock?.();
  }
}

/**
 * The machine-wide installer lock: a named pipe held for the run. It disappears with the process, so a power cut or a
 * closed window never leaves a stale lock behind.
 */
export function pipeLock(path = "\\\\.\\pipe\\linglot-installer"): Promise<(() => void) | undefined> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(undefined));
    server.listen(path, () => resolve(() => void server.close()));
  });
}

const RESTART_TASK = "LinglotRestartAfterInstall";

/** A one-shot SYSTEM task that starts the service in 5 minutes, in case this run dies while the service is stopped. */
async function scheduleRestart(run: RunCommand, log: InstallLog): Promise<void> {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$a = New-ScheduledTaskAction -Execute (Join-Path $env:SystemRoot 'System32\\sc.exe') -Argument 'start ${SERVICE.name}'`,
    "$t = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5)",
    "$p = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest",
    `Register-ScheduledTask -TaskName '${RESTART_TASK}' -Action $a -Trigger $t -Principal $p -Force | Out-Null`,
    "[Console]::Out.Write('REGISTERED')",
  ].join("\n");
  const r = await run("powershell", PS_ARGS, { input: psInput([script]), timeoutMs: 60_000 });
  log.line(r.code === 0 ? "restart task registered" : `restart task could not be registered (code ${r.code})`);
}

/** Deletes the one-shot restart task once the service runs again. */
async function removeScheduledRestart(run: RunCommand, log: InstallLog): Promise<void> {
  const script = `Unregister-ScheduledTask -TaskName '${RESTART_TASK}' -Confirm:$false -ErrorAction SilentlyContinue\n[Console]::Out.Write('REMOVED')`;
  const r = await run("powershell", PS_ARGS, { input: psInput([script]), timeoutMs: 60_000 });
  if (r.code !== 0) log.line(`restart task could not be removed (code ${r.code})`);
}

/** The reason in health.json when the bot wrote phase "failed" after `since` (an older file is a previous run's). */
function failedHeartbeat(dataDir: string, since: number): { vi: string; en: string } | undefined {
  try {
    const h = JSON.parse(readFileSync(join(dataDir, "health.json"), "utf8")) as { at?: unknown; phase?: unknown; reasonVi?: unknown; reasonEn?: unknown };
    if (h.phase !== "failed" || typeof h.at !== "string" || !(Date.parse(h.at) >= since) || typeof h.reasonVi !== "string") return undefined;
    return { vi: h.reasonVi, en: typeof h.reasonEn === "string" ? h.reasonEn : h.reasonVi };
  } catch {
    return undefined;
  }
}

/** True when 127.0.0.1:`port` can be bound now (nothing else listens there). */
function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
}

const TEST_TEXT = "Linglot: tin thử sau khi cài đặt. Nhận được tin này là kênh báo động đã chạy.\nLinglot: test message after the install. If it arrived, the alert channel works.";

/** Sends one real Telegram message and one remote check ping with the stored keys, says how each went, and lists the keys still missing. */
async function checkAlertKeys(h: Host, deps: InstallDeps, say: (vi: string, en?: string) => void): Promise<void> {
  const get = async (n: SecretName): Promise<string | undefined> => {
    try {
      return (await h.secrets.get(n))?.trim() || undefined;
    } catch {
      return undefined;
    }
  };
  const token = await get("TELEGRAM_BOT_TOKEN");
  const chatId = await get("TELEGRAM_CHAT_ID");
  if (token !== undefined && chatId !== undefined) {
    const r = await deps.telegramTest(token, chatId, TEST_TEXT);
    if (r.ok) {
      say("  Đã gửi một tin thử tới Telegram. Tri sẽ nhận được tin đó; nếu không nhận được, mã bot hoặc mã cuộc trò chuyện bị sai.", "A test message was sent to Telegram. Tri should receive it; if not, the bot token or the chat ID is wrong.");
    } else {
      say(`  CHƯA gửi được tin thử tới Telegram (${r.detail}): mã bot hoặc mã cuộc trò chuyện sai, hoặc máy chưa vào mạng. Báo động sẽ không tới Tri. Hãy nhập lại hai khoá ở Bảng điều khiển, mục Cài đặt, rồi bấm “Gửi thử báo động”.`, `The test message to Telegram FAILED (${r.detail}): the bot token or the chat ID is wrong, or the computer is offline. Alerts will not reach Tri. Enter both keys again on the dashboard, Settings, then press “Send a test alert”.`);
    }
  }
  const url = await get("HEALTHCHECK_URL");
  if (url !== undefined) {
    const r = await deps.remotePing(url);
    if (r.ok) say("  Đã báo cho dịch vụ kiểm tra từ xa.", "The remote check service was pinged.");
    else say(`  CHƯA báo được cho dịch vụ kiểm tra từ xa (${r.detail}): đường dẫn có thể sai.`, `The remote check ping FAILED (${r.detail}): the URL may be wrong.`);
  }
  const missing: string[] = [];
  for (const k of INSTALL_KEYS) if ((await get(k.name)) === undefined) missing.push(`  - ${k.missingVi} / ${k.missingEn}`);
  if (missing.length > 0) {
    say("  Còn thiếu các khoá sau (thêm ở Bảng điều khiển, mục Cài đặt):", "These keys are still missing (add them on the dashboard, Settings):");
    for (const m of missing) say(m);
  }
}

/** Free bytes on the volume holding `path` (the nearest existing parent). */
function freeBytes(path: string): Promise<number> {
  let p = path;
  while (!existsSync(p) && dirname(p) !== p) p = dirname(p);
  const s = statfsSync(p);
  return Promise.resolve(Number(s.bavail) * Number(s.bsize));
}

const reachable = async (url: string): Promise<boolean> => {
  try {
    const res = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(15_000) });
    await res.body?.cancel();
    return true;
  } catch {
    return false;
  }
};

/** At most `limit` bytes of a response body (the rest is cancelled), as UTF-8. */
export async function readAtMost(res: Response, limit: number): Promise<string> {
  if (!res.body) return "";
  const reader: ReadableStreamDefaultReader<Uint8Array> = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  await reader.cancel();
  return Buffer.concat(chunks).subarray(0, limit).toString("utf8");
}

const whoami = async (port: number, nonce: string): Promise<string | undefined> => {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/whoami?nonce=${nonce}`, { signal: AbortSignal.timeout(5_000) });
    return await readAtMost(res, 1024);
  } catch {
    return undefined;
  }
};

/** Windows tools by full System32 path, so nothing in the kit folder or on PATH can stand in for them. */
export function systemTool(cmd: string, systemRoot: string): string {
  const sys = join(systemRoot, "System32");
  const tools: Record<string, string> = {
    powershell: join(sys, "WindowsPowerShell", "v1.0", "powershell.exe"),
    icacls: join(sys, "icacls.exe"),
    "sc.exe": join(sys, "sc.exe"),
    powercfg: join(sys, "powercfg.exe"),
    "explorer.exe": join(systemRoot, "explorer.exe"),
  };
  return tools[cmd] ?? cmd;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const systemRoot = process.env.SystemRoot ?? "C:\\Windows";
  const startedIn = process.cwd();
  // The elevated process starts in System32 anyway; make sure no tool is ever looked up in the user's folder.
  if (process.platform === "win32") process.chdir(join(systemRoot, "System32"));
  process.exitCode = await runInstall(process.argv.slice(2), {
    root: "C:\\Linglot",
    kitDir: dirname(fileURLToPath(import.meta.url)),
    cwd: startedIn,
    run: (cmd, args, o) => runCommand(systemTool(cmd, systemRoot), args, o),
    io: { print: (l) => console.log(consoleText(l)), promptHidden: (label) => promptHidden(consoleText(label), process.stdin, process.stdout), ask: (label) => promptLine(consoleText(label), process.stdin, process.stdout) },
    releaseSource: (getToken, repo) => githubReleaseSource({ repo, getToken }),
    extract: tarExtract,
    osRelease: release,
    freeBytes,
    online: () => reachable("https://api.github.com/"),
    whoami,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    nowIso: () => new Date().toISOString(),
    nodeVersion: process.versions.node,
    telegramTest: (token, chatId, text) => sendTelegramText({ token, chatId, text }),
    remotePing: (url) => pingRemoteCheck(url),
    singleInstance: () => pipeLock(),
    portFree,
    onInterrupt: (handler) => {
      // Ctrl+C, Ctrl+Break and closing the console (SIGHUP, about 10 s before Windows ends the process).
      const signals: NodeJS.Signals[] = ["SIGINT", "SIGBREAK", "SIGHUP"];
      const on = (): void => void handler().catch(() => {}).finally(() => process.exit(1));
      for (const sig of signals) process.on(sig, on);
      return () => {
        for (const sig of signals) process.off(sig, on);
      };
    },
  });
}
