import { randomBytes } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { homedir, release } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { MachineConfig } from "@linglot/core";
import { createHost, lockInstallAcls, runCommand, winswXml, type Host, type RunCommand, type SecretName, type ServiceInstall } from "@linglot/host";
import { githubReleaseSource, readManifest, readPointer, readReleaseRepo, sha256File, tarExtract, writePointer, type Extract, type ReleaseSource } from "@linglot/launcher";
import { INSTALL_KEYS, parseEnvKeys, promptHidden } from "./keys.js";
import { userDesktop, writeShortcuts } from "./shortcuts.js";

/**
 * The Windows installer (`install.mjs`, started elevated by `Cai dat Linglot.cmd` with the kit's own Node). Every step is
 * printed in Vietnamese and logged to `<root>\data\logs\install.log` (never a key). Running it again repairs: files under
 * `bin\` are refreshed with the service stopped, `data\` is left as it is, the service is installed only when missing.
 * Every Windows effect goes through `run` (tests inject a fake).
 */
export type InstallIo = { print(line: string): void; promptHidden(labelVi: string): Promise<string> };

export type InstallDeps = {
  /** `C:\Linglot`. */
  root: string;
  /** The unpacked kit: `node\node.exe`, `WinSW-x64.exe`, `install.mjs`. */
  kitDir: string;
  run: RunCommand;
  io: InstallIo;
  releaseSource: (getToken: () => Promise<string | undefined>, repo: string) => ReleaseSource;
  extract: Extract;
  /** `os.release()`, e.g. `10.0.26100`. */
  osRelease: () => string;
  freeBytes: (path: string) => Promise<number>;
  online: () => Promise<boolean>;
  adminPageUp: (port: number) => Promise<boolean>;
  sleep: (ms: number) => Promise<void>;
  nowIso: () => string;
  /** The kit's Node version (`process.versions.node`): the release must need exactly this one. */
  nodeVersion: string;
};

const MIN_BUILD = 19041;
const MIN_FREE = 5 * 1024 ** 3;
const DEFAULT_PORT = 47800;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
const TOKEN = /^[0-9a-f]{64}$/;
const PS_ARGS = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "-"];
const SERVICE: Pick<ServiceInstall, "name" | "display"> = { name: "LinglotAssistant", display: "Linglot Assistant" };

/** A failure the user can act on: the message is Vietnamese. */
class InstallError extends Error {}

type Options = { userSid?: string; importKeys?: string; githubToken: boolean; elevationRefused: boolean };

function parseArgs(args: string[]): Options {
  const o: Options = { githubToken: false, elevationRefused: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    const value = (): string => {
      const v = args[++i];
      if (v === undefined || v.startsWith("--")) throw new InstallError(`Thiếu giá trị sau ${a}.`);
      return v;
    };
    if (a === "--elevated") continue; // set by the .cmd after it elevated itself
    else if (a === "--user-sid") o.userSid = value();
    else if (a === "--import-keys") o.importKeys = value();
    else if (a === "--github-token") o.githubToken = true;
    else if (a === "--elevation-refused") o.elevationRefused = true;
    else throw new InstallError(`Không hiểu tuỳ chọn "${a}". Dùng: --import-keys <tệp .env>, --github-token.`);
  }
  return o;
}

/** install.log, written once `data\logs` exists (lines before that are kept and flushed). Known key values are masked. */
class InstallLog {
  private file: string | undefined;
  private pending: string[] = [];
  private readonly secrets = new Set<string>();
  constructor(private readonly nowIso: () => string) {}
  hide(value: string): void {
    if (value !== "") this.secrets.add(value);
  }
  attach(file: string): void {
    this.file = file;
    appendFileSync(file, this.pending.join(""), "utf8");
    this.pending = [];
  }
  line(message: string): void {
    let text = message.replace(/[\r\n]+/g, " ");
    for (const s of this.secrets) text = text.split(s).join("***");
    const entry = `${this.nowIso()} ${text}\n`;
    if (this.file === undefined) this.pending.push(entry);
    else appendFileSync(this.file, entry, "utf8");
  }
}

const atomicCopy = (from: string, to: string): void => {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, `${to}.tmp`);
  renameSync(`${to}.tmp`, to);
};

/** The admin token (`data\config\admin-token`): 32 random bytes as hex, the format packages/admin `ensureToken` reads; an existing valid one is kept. */
function ensureAdminToken(file: string): string {
  try {
    const existing = readFileSync(file, "utf8").trim();
    if (TOKEN.test(existing)) return existing;
  } catch {
    // missing: create below
  }
  const token = randomBytes(32).toString("hex");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${token}\n`, { mode: 0o600 });
  return token;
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
  const r = await run("powershell", PS_ARGS, { input: script, timeoutMs: 30_000 });
  const m = /^(True|False) (S-1-[\d-]+)$/.exec(r.stdout.trim());
  return { admin: r.code === 0 && m?.[1] === "True", sid: m?.[2] };
}

function windowsBuild(osRelease: string): number {
  const [major, , build] = osRelease.split(".").map(Number);
  return major !== undefined && major >= 10 ? (build ?? 0) : 0;
}

type Release = { version: string; launcher: string; node: string };

/** The version folder's facts, or undefined when it is not a complete bundle. */
function installedRelease(root: string, version: string | null): Release | undefined {
  if (version === null) return undefined;
  const dir = join(root, "versions", version);
  if (!["bot.mjs", "boot.mjs", "launcher.mjs"].every((f) => existsSync(join(dir, f)))) return undefined;
  try {
    const m = readManifest(dir);
    if (m.version !== version) return undefined;
    return { version, launcher: VERSION.test(m.minLauncher) ? m.minLauncher : version, node: m.node };
  } catch {
    return undefined;
  }
}

/** Download → SHA-256 → extract into `versions\<v>.partial` → manifest → one rename (the updater's order). Staging files are removed on failure. */
async function downloadRelease(source: ReleaseSource, root: string, extract: Extract, nodeVersion: string, log: InstallLog): Promise<Release> {
  const rel = await source.release(0);
  if (rel === null) throw new InstallError("Chưa có bản phát hành nào của Linglot trên GitHub. Báo Tri.");
  if (!VERSION.test(rel.version)) throw new InstallError(`Tên bản "${rel.version}" không hợp lệ. Báo Tri.`);
  const already = installedRelease(root, rel.version);
  if (already && already.node === nodeVersion) {
    log.line(`version ${rel.version} is already on disk; not downloading it again`);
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
    if (!expected) throw new InstallError("Không đọc được mã kiểm tra SHA-256 của bản tải về.");
    if ((await sha256File(part)) !== expected) throw new InstallError("Mã kiểm tra SHA-256 không khớp: bản tải về bị hỏng hoặc bị thay đổi. Chạy lại trình cài đặt.");
    await extract(part, partial);
    rmSync(part, { force: true });
    const m = readManifest(partial);
    if (m.version !== rel.version || m.build !== rel.build) throw new InstallError(`Bản tải về ghi ${m.version} (build ${m.build}), không phải ${rel.version}. Báo Tri.`);
    if (m.node !== nodeVersion) throw new InstallError(`Bản ${rel.version} cần Node ${m.node} nhưng bộ cài này có Node ${nodeVersion}: hãy tải bộ cài Linglot-CaiDat.zip mới nhất.`);
    for (const f of ["bot.mjs", "boot.mjs", "launcher.mjs"]) if (!existsSync(join(partial, f))) throw new InstallError(`Bản tải về thiếu tệp ${f}. Báo Tri.`);
    const dir = join(versions, rel.version);
    rmSync(dir, { recursive: true, force: true }); // an incomplete leftover of an earlier attempt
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
  throw new InstallError("Không dừng được dịch vụ Linglot để làm mới tệp. Khởi động lại máy rồi chạy lại trình cài đặt.");
}

const NEXT_STEPS_VI = [
  "",
  "Việc tiếp theo: đăng nhập Zalo cho bot (trình cài đặt không làm việc này).",
  "  1. Mở “Bảng điều khiển Linglot” trên màn hình nền (trang có thể đã tự mở).",
  "  2. Chọn mục “Zalo”. Khi bot chưa đăng nhập, trang hiện mã QR và tự tải lại mỗi 5 giây.",
  "  3. Mở Zalo trên điện thoại của tài khoản Linglot, quét mã QR và bấm xác nhận đăng nhập.",
  "Khoá chưa nhập lúc cài có thể nhập sau ở mục “Cài đặt” của Bảng điều khiển.",
];

/** Runs the installer; resolves with the process exit code (0 done, 1 stopped with a Vietnamese reason). */
export async function runInstall(args: string[], deps: InstallDeps): Promise<number> {
  const log = new InstallLog(deps.nowIso);
  const say = (vi: string): void => {
    deps.io.print(vi);
    log.line(vi);
  };
  const dataDir = join(deps.root, "data");
  try {
    const o = parseArgs(args);
    if (o.elevationRefused) {
      deps.io.print("Cần quyền quản trị (Administrator) để cài đặt Linglot. Hãy bấm đúp lại tệp “Cai dat Linglot.cmd” và chọn “Có” (Yes) khi Windows hỏi.");
      return 1;
    }
    log.line(`installer started (node ${deps.nodeVersion}, args: ${args.filter((a) => a.startsWith("--")).join(" ")})`);

    // 1. Checks, before anything is changed.
    say("[1/9] Kiểm tra máy…");
    const who = await identity(deps.run);
    if (!who.admin) throw new InstallError("Trình cài đặt cần chạy với quyền quản trị (Administrator). Hãy bấm đúp tệp “Cai dat Linglot.cmd”.");
    const build = windowsBuild(deps.osRelease());
    if (build < MIN_BUILD) throw new InstallError(`Cần Windows 10 bản 2004 (build ${MIN_BUILD}) trở lên; máy này là build ${build}. Hãy cập nhật Windows trước.`);
    const free = await deps.freeBytes(deps.root);
    if (free < MIN_FREE) throw new InstallError(`Ổ đĩa chỉ còn ${(free / 1024 ** 3).toFixed(1)} GB trống; cần ít nhất 5 GB.`);
    let envKeys = new Map<SecretName, string>();
    if (o.importKeys !== undefined) {
      try {
        envKeys = parseEnvKeys(readFileSync(o.importKeys, "utf8"));
      } catch {
        throw new InstallError(`Không đọc được tệp khoá ${o.importKeys}.`);
      }
      for (const v of envKeys.values()) log.hide(v);
    }
    const current = installedRelease(deps.root, readPointer(deps.root));
    const repair = current !== undefined || existsSync(join(deps.root, "bin", "launcher", "boot.mjs"));
    const online = await deps.online();
    if (!online && current === undefined) throw new InstallError("Máy chưa vào được Internet (không mở được GitHub). Kiểm tra mạng rồi chạy lại.");
    say(repair ? "  Đã có Linglot trên máy: chạy ở chế độ sửa chữa, dữ liệu giữ nguyên." : "  Máy đạt yêu cầu.");
    if (!online) say("  Chưa vào được Internet; vẫn sửa chữa được vì không cần tải gì.");

    // 2. Folders.
    say("[2/9] Tạo thư mục…");
    for (const d of [join(deps.root, "bin"), join(deps.root, "versions"), join(dataDir, "config"), join(dataDir, "logs")]) mkdirSync(d, { recursive: true });
    log.attach(join(dataDir, "logs", "install.log"));

    // 3. Keys, stored with DPAPI by the host's secret store (values go to PowerShell on stdin only).
    say("[3/9] Khoá bí mật…");
    const cfg: MachineConfig = { host: "windows-service", adminPort: adminPort(dataDir), testMode: false, testAllowList: [], releaseRepo: readReleaseRepo(dataDir), admins: [], dataDir };
    const host = createHost(cfg, deps.root, { run: deps.run, nowIso: deps.nowIso, warn: (m) => log.line(`secret store: ${m}`) });
    for (const [name, value] of envKeys) await host.secrets.set(name, value);
    if (o.importKeys !== undefined) {
      log.line(`imported from a .env file: ${[...envKeys.keys()].join(", ") || "(none)"}`);
      say(`  Đã lưu ${envKeys.size} khoá từ tệp ${o.importKeys}.`);
      say(`  QUAN TRỌNG: tệp đó chứa khoá ở dạng chữ thường. Hãy xoá tệp ${o.importKeys} ngay sau khi cài xong (và dọn cả Thùng rác).`);
    }
    const stored = new Set(await host.secrets.list());
    let githubToken: string | undefined;
    const ask = async (name: SecretName, labelVi: string): Promise<string | undefined> => {
      const keep = stored.has(name) ? "đã có, Enter để giữ nguyên" : "Enter để bỏ qua";
      const value = await deps.io.promptHidden(`  ${labelVi} (${keep})`);
      if (value === "") return undefined;
      log.hide(value);
      await host.secrets.set(name, value);
      log.line(`stored ${name}`);
      deps.io.print("  Đã lưu.");
      return value;
    };
    for (const k of INSTALL_KEYS) if (!envKeys.has(k.name)) await ask(k.name, k.labelVi);
    if (o.githubToken) githubToken = await ask("GITHUB_READ_TOKEN", "Token GitHub chỉ đọc");

    // 4. The bot itself: keep the installed version (updates go through “Cập nhật Linglot”), else download the newest.
    say("[4/9] Tải bản Linglot mới nhất…");
    let rel: Release;
    if (current !== undefined) {
      rel = current;
      say(`  Giữ bản đang có ${current.version}; cập nhật bằng “Cập nhật Linglot”.`);
    } else {
      const getToken = async (): Promise<string | undefined> => githubToken ?? (await host.secrets.get("GITHUB_READ_TOKEN"));
      rel = await downloadRelease(deps.releaseSource(getToken, cfg.releaseRepo), deps.root, deps.extract, deps.nodeVersion, log);
      writePointer(deps.root, rel.version);
      say(`  Đã tải và kiểm tra bản ${rel.version}.`);
    }

    // 5. Files under bin\ (the service is stopped first so nothing is in use).
    say("[5/9] Chép chương trình…");
    const status = await host.service.status();
    if (status === "unknown") throw new InstallError("Không đọc được trạng thái dịch vụ Linglot. Khởi động lại máy rồi chạy lại trình cài đặt.");
    if (status === "running" || status === "stopping") await stopService(host, status === "running", deps.sleep);
    const bin = join(deps.root, "bin");
    const versionDir = join(deps.root, "versions", rel.version);
    if (rel.node === deps.nodeVersion || !existsSync(join(bin, "node", "node.exe"))) atomicCopy(join(deps.kitDir, "node", "node.exe"), join(bin, "node", "node.exe"));
    else say(`  Giữ Node đang có (bản ${rel.version} cần Node ${rel.node}, bộ cài có Node ${deps.nodeVersion}).`);
    atomicCopy(join(versionDir, "boot.mjs"), join(bin, "launcher", "boot.mjs"));
    const launcherPointer = join(bin, "launcher", "current.txt");
    const launcherNow = readPointer(join(bin, "launcher"), launcherPointer);
    if (launcherNow === null || !existsSync(join(bin, "launcher", launcherNow, "launcher.mjs"))) {
      atomicCopy(join(versionDir, "launcher.mjs"), join(bin, "launcher", rel.launcher, "launcher.mjs"));
      writePointer(join(bin, "launcher"), rel.launcher, undefined, launcherPointer);
    }
    const winswExe = join(bin, "service", `${SERVICE.name}.exe`);
    atomicCopy(join(deps.kitDir, "WinSW-x64.exe"), winswExe);
    log.line(`files under bin refreshed (version ${rel.version})`);

    // 6. Machine settings and the admin token (both kept when present).
    say("[6/9] Cấu hình máy…");
    const machineYaml = join(dataDir, "config", "machine.yaml");
    if (!existsSync(machineYaml)) writeFileSync(machineYaml, "host: windows-service\n", "utf8");
    const token = ensureAdminToken(join(dataDir, "config", "admin-token"));
    log.hide(token);

    // 7. Access rights: install root for SYSTEM/Administrators (users read), data\ for SYSTEM/Administrators only.
    say("[7/9] Khoá quyền truy cập thư mục dữ liệu…");
    const userSid = o.userSid ?? who.sid;
    await lockInstallAcls(deps.run, deps.root, dataDir, userSid);

    // 8. The service: bin\node\node.exe bin\launcher\boot.mjs, installed only when missing; and no sleep on AC power.
    say("[8/9] Cài và chạy dịch vụ Linglot…");
    const service: ServiceInstall = { ...SERVICE, exe: join(bin, "node", "node.exe"), args: [join(bin, "launcher", "boot.mjs")] };
    if (status === "missing") {
      await host.service.install(service);
      log.line("service installed");
    } else {
      writeFileSync(join(bin, "service", `${SERVICE.name}.xml`), winswXml(service), "utf8");
    }
    await host.service.start();
    log.line("service started");
    const power = await deps.run("powercfg", ["/change", "standby-timeout-ac", "0"], { timeoutMs: 30_000 });
    if (power.code !== 0) say("  Chưa tắt được chế độ ngủ khi cắm điện; hãy chỉnh trong Cài đặt > Nguồn > Không bao giờ.");

    // 9. Shortcuts on the signed-in user's desktop, then the dashboard.
    say("[9/9] Tạo biểu tượng trên màn hình nền…");
    const port = cfg.adminPort;
    const fallback = join(homedir(), "Desktop");
    const desktop = (userSid !== undefined ? await userDesktop(deps.run, userSid) : undefined) ?? (existsSync(fallback) ? fallback : undefined);
    if (desktop === undefined) {
      say("  Không tìm thấy màn hình nền nên chưa tạo được biểu tượng. Báo Tri.");
    } else {
      const [dashboard] = writeShortcuts(desktop, port, token);
      log.line("shortcuts written");
      let up = false;
      for (let i = 0; i < 30 && !(up = await deps.adminPageUp(port)); i++) await deps.sleep(3_000);
      // explorer.exe hands the file to the signed-in user's browser (not elevated); the token never is on a command line.
      if (up && dashboard !== undefined) await deps.run("explorer.exe", [dashboard], { timeoutMs: 30_000 });
      else say("  Bảng điều khiển chưa sẵn sàng; vài phút nữa hãy bấm đúp “Bảng điều khiển Linglot” trên màn hình nền.");
    }
    say("Cài đặt xong.");
    for (const l of NEXT_STEPS_VI) deps.io.print(l);
    log.line("install finished");
    return 0;
  } catch (err) {
    const known = err instanceof InstallError;
    const msg = err instanceof Error ? err.message : String(err);
    log.line(`install stopped: ${known ? msg : `${err instanceof Error ? err.name : "error"}: ${msg}`}`);
    deps.io.print("");
    deps.io.print(`Cài đặt chưa xong: ${known ? msg : `lỗi không mong đợi (${msg})`}`);
    deps.io.print(`Có thể chạy lại tệp cài đặt bất cứ lúc nào. Nếu vẫn lỗi, gửi Tri tệp ${join(dataDir, "logs", "install.log")}.`);
    return 1;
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

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runInstall(process.argv.slice(2), {
    root: "C:\\Linglot",
    kitDir: dirname(fileURLToPath(import.meta.url)),
    run: runCommand,
    io: { print: (l) => console.log(l), promptHidden: (label) => promptHidden(label, process.stdin, process.stdout) },
    releaseSource: (getToken, repo) => githubReleaseSource({ repo, getToken }),
    extract: tarExtract,
    osRelease: release,
    freeBytes,
    online: () => reachable("https://api.github.com/"),
    adminPageUp: (port) => reachable(`http://127.0.0.1:${port}/`),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    nowIso: () => new Date().toISOString(),
    nodeVersion: process.versions.node,
  });
}
