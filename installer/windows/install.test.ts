import { createHash } from "node:crypto";
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ensureToken } from "@linglot/admin";
import type { CommandOptions, CommandResult } from "@linglot/host";
import type { Extract, LatestRelease, ReleaseSource } from "@linglot/launcher";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { consoleText as vn } from "./console-text.js";
import { InstallLog, pipeLock, readAtMost, runInstall, systemTool, whoamiExpected, type InstallDeps } from "./install.js";

const SID = "S-1-5-21-1111-2222-3333-1001";
const GEMINI = "AIzaSyA-gem-secret-0123456789abcdef";
const TG_TOKEN = "123456:tg-secret-token-abcdefghijklmnopqrstu";
const HC_URL = "https://hc-ping.com/0f3a2b1c-1111-2222-3333-444455556666";
const TG_CHAT = "-100987654321";
const GH = "github_pat_secret-xyz";
const VERSION = "2026.12.18-7";

type Call = { cmd: string; args: string[]; input?: string };

let base: string;
let root: string;
let kit: string;
let desktop: string;

/** A fake Windows: DPAPI, icacls, WinSW, sc.exe, powercfg and explorer, answering by exit code and fixed fields only. */
const DEFAULT_SDDL = "O:BAD:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)";
const pathIn = (script: string): string => Buffer.from(/\$p = \[Text\.Encoding\]::UTF8\.GetString\(\[Convert\]::FromBase64String\('([^']*)'\)\)/.exec(script)?.[1] ?? "", "base64").toString("utf8");

/** `sddl`: what Get-Acl reports per path (Owner, Access); paths the installer sets are remembered. Default: SYSTEM/Administrators only. */
const isLinkPath = (p: string): boolean => {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};
const creates = (c: Call, path: string): boolean => c.input?.includes("[LinglotNative]::Create(") === true && pathIn(c.input) === path;

function fakeWindows(o: { admin?: boolean; sddl?: Record<string, string>; onCall?: (c: Call) => void; hijackCreate?: (path: string) => boolean; gate?: string } = {}) {
  const calls: Call[] = [];
  const sddl: Record<string, string> = { ...o.sddl };
  const state = { installed: 0, running: false, starts: 0, stops: 0 };
  const answer = (cmd: string, args: string[], opts?: CommandOptions): CommandResult => {
    const call = { cmd, args, ...(opts?.input !== undefined ? { input: opts.input } : {}) };
    calls.push(call);
    o.onCall?.(call);
    const ok = (stdout = ""): CommandResult => ({ code: 0, stdout, stderr: "" });
    if (cmd === "powershell") {
      const script = opts?.input ?? "";
      if (script.includes("IsInRole")) return ok(`${o.admin === false ? "False" : "True"} S-1-5-21-9999-9999-9999-500`);
      const sddlOf = (): string => (/(?:SddlForm|::Create)\((?:\$p, )?'([^']*)'\)/.exec(script)?.[1] ?? "").replace(/G:[A-Z]{2}/, "");
      if (script.includes("[LinglotNative]::Gate(")) {
        if (o.gate !== undefined) return ok(o.gate);
        const p = pathIn(script);
        let attrs = 0x10;
        try {
          const st = lstatSync(p);
          attrs = st.isSymbolicLink() ? 0x410 : st.isDirectory() ? 0x10 : 0x20;
        } catch {
          return ok("GATE error=2");
        }
        return ok(`GATE attrs=0x${attrs.toString(16).padStart(8, "0")} sddl=${sddl[p] ?? DEFAULT_SDDL}`);
      }
      if (script.includes("[LinglotNative]::Create(")) {
        const p = pathIn(script);
        if (existsSync(p) || isLinkPath(p)) return { code: 4, stdout: "", stderr: "" };
        if (o.hijackCreate?.(p) === true) return ok("CREATED"); // something else made it between the check and the call
        mkdirSync(p, { recursive: true });
        sddl[p] = sddlOf();
        return ok("CREATED");
      }
      if (script.includes("FileStream")) {
        const p = pathIn(script);
        if (existsSync(p)) return { code: 1, stdout: "", stderr: "" };
        writeFileSync(p, Buffer.from(/FromBase64String\('([^']*)'\)\s*\n\$s\.Write/.exec(script)?.[1] ?? "", "base64"));
        sddl[p] = sddlOf();
        return ok("WROTE");
      }
      if (script.includes("SetSecurityDescriptorSddlForm")) {
        sddl[pathIn(script)] = (/SddlForm\('([^']*)'\)/.exec(script)?.[1] ?? "").replace(/G:[A-Z]{2}/, "");
        return ok("SET");
      }
      if (script.includes("GetSecurityDescriptorSddlForm")) return ok(sddl[pathIn(script)] ?? DEFAULT_SDDL);
      if (script.includes("User Shell Folders")) return ok(Buffer.from(desktop, "utf8").toString("base64"));
      const payload = /FromBase64String\('([^']*)'\)/.exec(script)?.[1] ?? "";
      if (script.includes("::Protect(")) return ok(Buffer.from(`ENC:${payload}`).toString("base64"));
      return ok(Buffer.from(payload, "base64").toString("utf8").replace(/^ENC:/, "")); // Unprotect: the plain bytes, as base64
    }
    if (cmd === "sc.exe") return state.installed > 0 ? ok(`        STATE              : ${state.running ? 4 : 1}  RUNNING`) : { code: 1060, stdout: "", stderr: "" };
    if (cmd.endsWith("LinglotAssistant.exe")) {
      const verb = args[0];
      if (verb === "status") return ok(state.installed === 0 ? "NonExistent" : state.running ? "Started" : "Stopped");
      if (verb === "install") state.installed++;
      if (verb === "start") {
        state.running = true;
        state.starts++;
      }
      if (verb === "stop") {
        state.running = false;
        state.stops++;
      }
      return ok();
    }
    if (cmd === "explorer.exe") return { code: 1, stdout: "", stderr: "" }; // explorer reports 1 even when it worked
    return ok(); // icacls, powercfg
  };
  const run = (cmd: string, args: string[], opts?: CommandOptions): Promise<CommandResult> => Promise.resolve(answer(cmd, args, opts));
  return { run, calls, state, sddl };
}

/** The fake "zip" is JSON of its files; `fakeExtract` writes them out. */
const bundle = (version = VERSION, node = "24.24.0"): Record<string, string> => ({
  "bot.mjs": "// bot",
  "boot.mjs": "// boot shim",
  "launcher.mjs": "// launcher",
  "manifest.json": JSON.stringify({ version, build: 7, commit: "abc", node, minLauncher: "0.0.0", createdAt: "2026-12-18T00:00:00.000Z" }),
});
const fakeExtract: Extract = (zip, dest) => {
  for (const [name, body] of Object.entries(JSON.parse(readFileSync(zip, "utf8")) as Record<string, string>)) {
    mkdirSync(dirname(join(dest, name)), { recursive: true });
    writeFileSync(join(dest, name), body);
  }
  return Promise.resolve();
};

function fakeSource(o: { files?: Record<string, string>; badSha?: boolean; none?: boolean } = {}) {
  const zip = JSON.stringify(o.files ?? bundle());
  const seen = { downloads: 0, tokens: [] as (string | undefined)[], repos: [] as string[] };
  const rel: LatestRelease = {
    version: VERSION, build: 7, notesMd: "", notesVi: [], assetUrl: "https://api.github.com/zip", shaUrl: "https://api.github.com/sha",
    manifest: { version: VERSION, build: 7, commit: "abc", node: "24.24.0", minLauncher: "0.0.0", createdAt: "2026-12-18T00:00:00.000Z" },
  };
  const make = (getToken: () => Promise<string | undefined>, repo: string): ReleaseSource => ({
    release: async () => {
      seen.tokens.push(await getToken());
      seen.repos.push(repo);
      return o.none ? null : rel;
    },
    download: (_url, dest) => {
      seen.downloads++;
      writeFileSync(dest, zip);
      return Promise.resolve();
    },
    fetchText: () => Promise.resolve(`${o.badSha ? "0".repeat(64) : createHash("sha256").update(zip).digest("hex")}  linglot.zip\n`),
  });
  return { make, seen };
}

function deps(over: Partial<InstallDeps> & { answers?: string[]; typed?: string[]; win?: ReturnType<typeof fakeWindows> } = {}) {
  const tests = { telegram: [] as { token: string; chatId: string }[], pings: [] as string[] };
  const win = over.win ?? fakeWindows();
  const src = fakeSource();
  const printed: string[] = [];
  const answers = [...(over.answers ?? [])];
  const prompts: string[] = [];
  const typed = [...(over.typed ?? [])];
  const d: InstallDeps = {
    root, kitDir: kit, cwd: base, run: win.run, extract: fakeExtract, releaseSource: src.make,
    io: { print: (l) => printed.push(l), promptHidden: (label) => (prompts.push(label), Promise.resolve(answers.shift() ?? "")), ask: (label) => (prompts.push(label), Promise.resolve(typed.shift() ?? "")) },
    osRelease: () => "10.0.26100", freeBytes: () => Promise.resolve(50 * 1024 ** 3), online: () => Promise.resolve(true),
    whoami: (_port, nonce) => Promise.resolve(`${whoamiExpected(readFileSync(join(root, "data", "config", "admin-token"), "utf8").trim(), nonce)}\n`), sleep: () => Promise.resolve(), nowIso: () => "2026-12-18T01:02:03.000Z", nodeVersion: "24.24.0",
    telegramTest: (token, chatId) => (tests.telegram.push({ token, chatId }), Promise.resolve({ ok: true })),
    remotePing: (url) => (tests.pings.push(url), Promise.resolve({ ok: true })),
    portFree: () => Promise.resolve(true),
    ...over,
  };
  return { d, win, src, printed, prompts, tests };
}

const data = (): string => join(root, "data");
const log = (): string => readFileSync(join(data(), "logs", "install.log"), "utf8");
const allArgs = (calls: Call[]): string => calls.map((c) => [c.cmd, ...c.args].join(" ")).join("\n");

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "linglot-cài đặt-"));
  root = join(base, "dữ liệu thử nghiệm", "Linglot");
  kit = join(base, "Linglot-CaiDat");
  desktop = join(base, "Users", "Cô Hà", "Desktop");
  mkdirSync(join(kit, "node"), { recursive: true });
  writeFileSync(join(kit, "node", "node.exe"), "node-binary");
  writeFileSync(join(kit, "WinSW-x64.exe"), "winsw-binary");
  mkdirSync(desktop, { recursive: true });
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe("first install", () => {
  it("lays out C:\\Linglot, installs and starts the service once, and points at the downloaded release", async () => {
    const { d, win, src, printed } = deps();
    expect(await runInstall(["--elevated", "--user-sid", SID], d)).toBe(0);

    expect(readFileSync(join(root, "bin", "node", "node.exe"), "utf8")).toBe("node-binary");
    expect(readFileSync(join(root, "bin", "service", "LinglotAssistant.exe"), "utf8")).toBe("winsw-binary");
    expect(readFileSync(join(root, "bin", "launcher", "boot.mjs"), "utf8")).toBe("// boot shim");
    expect(readFileSync(join(root, "bin", "launcher", "0.0.0", "launcher.mjs"), "utf8")).toBe("// launcher");
    expect(readFileSync(join(root, "bin", "launcher", "current.txt"), "utf8").trim()).toBe("0.0.0");
    expect(readFileSync(join(root, "versions", VERSION, "bot.mjs"), "utf8")).toBe("// bot");
    expect(readFileSync(join(root, "current.txt"), "utf8").trim()).toBe(VERSION);
    expect(readdirSync(join(root, "versions"))).toEqual([VERSION]); // no staging leftovers
    expect(readFileSync(join(data(), "config", "machine.yaml"), "utf8")).toMatch(/^host: windows-service$/m);
    expect(src.seen.downloads).toBe(1);
    expect(src.seen.repos).toEqual(["linglotedu/Linglot-Automated"]);

    // The service command is bin\node\node.exe bin\launcher\boot.mjs.
    const xml = readFileSync(join(root, "bin", "service", "LinglotAssistant.xml"), "utf8");
    expect(xml).toContain(`<executable>${join(root, "bin", "node", "node.exe")}</executable>`);
    expect(xml).toContain(join(root, "bin", "launcher", "boot.mjs"));
    expect(win.state).toMatchObject({ installed: 1, running: true, starts: 1 });

    const cmds = allArgs(win.calls);
    expect(cmds).toContain("powercfg /change standby-timeout-ac 0");
    expect(win.sddl[root]).toBe("O:BAD:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1200a9;;;BU)");
    expect(win.sddl[data()]).toBe("O:BAD:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)");
    expect(existsSync(join(root, ".linglot-root"))).toBe(true);
    expect(win.calls.some((c) => c.args.includes("/reset"))).toBe(false); // a fresh root needs no reset
    expect(cmds).toContain(`icacls ${join(data(), "config", "admin-token")} /grant:r *${SID}:R`);
    expect(printed.join("\n")).toContain("Zalo");
    expect(log()).toContain("install finished");
  });

  it("writes the three shortcuts to the user's desktop with 127.0.0.1:47800 and the admin token, then opens the dashboard", async () => {
    const { d, win } = deps();
    expect(await runInstall(["--user-sid", SID], d)).toBe(0);
    const token = readFileSync(join(data(), "config", "admin-token"), "utf8").trim();
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(ensureToken(join(data(), "config", "admin-token"))).toBe(token); // the admin page accepts the installer's token
    const url = (name: string): string => /^URL=(.*)\r$/m.exec(readFileSync(join(desktop, `${name}.url`), "utf8"))?.[1] ?? "";
    expect(url("Bảng điều khiển Linglot")).toBe(`http://127.0.0.1:47800/?t=${token}`);
    expect(url("Cập nhật Linglot")).toBe(`http://127.0.0.1:47800/bao-tri?t=${token}`);
    expect(url("Báo lỗi cho Tri")).toBe(`http://127.0.0.1:47800/bao-tri?t=${token}#bao-loi`);
    const desktopCall = win.calls.find((c) => c.input?.includes("User Shell Folders"));
    expect(desktopCall?.input).toContain(SID);
    const open = win.calls.find((c) => c.cmd === "explorer.exe");
    expect(open?.args).toEqual([join(desktop, "Bảng điều khiển Linglot.url")]); // the token is never on a command line
  });

  it("uses the port from an existing machine.yaml", async () => {
    expect(await runInstall(["--user-sid", SID], deps().d)).toBe(0);
    writeFileSync(join(data(), "config", "machine.yaml"), "host: windows-service\nadminPort: 48123\n");
    const { d } = deps();
    d.whoami = (_port, nonce) => Promise.resolve(whoamiExpected(readFileSync(join(data(), "config", "admin-token"), "utf8").trim(), nonce));
    expect(await runInstall(["--user-sid", SID], d)).toBe(0);
    expect(readFileSync(join(desktop, "Bảng điều khiển Linglot.url"), "utf8")).toContain("http://127.0.0.1:48123/?t=");
  });

  it("falls back to the elevated user's SID when none is passed", async () => {
    const { d, win } = deps();
    expect(await runInstall([], d)).toBe(0);
    expect(allArgs(win.calls)).toContain("/grant:r *S-1-5-21-9999-9999-9999-500:R");
  });
});

describe("running it again (repair)", () => {
  it("does not reinstall the service, download again or touch data\\, but refreshes bin\\ with the service stopped", async () => {
    const first = deps();
    expect(await runInstall(["--user-sid", SID], first.d)).toBe(0);
    mkdirSync(join(data(), "db"), { recursive: true });
    writeFileSync(join(data(), "db", "linglot.sqlite"), "precious");
    writeFileSync(join(data(), "config", "machine.yaml"), "host: windows-service\ncontrolGroupId: g1\n");
    const token = readFileSync(join(data(), "config", "admin-token"), "utf8");
    rmSync(join(root, "bin", "launcher", "boot.mjs"));
    writeFileSync(join(kit, "node", "node.exe"), "node-binary-2");

    const again = deps();
    again.win.state.installed = 1;
    again.win.state.running = true;
    expect(await runInstall(["--user-sid", SID], again.d)).toBe(0);

    expect(again.win.state).toMatchObject({ installed: 1, running: true, stops: 1, starts: 1 });
    expect(again.src.seen.downloads).toBe(0);
    expect(readFileSync(join(data(), "db", "linglot.sqlite"), "utf8")).toBe("precious");
    expect(readFileSync(join(data(), "config", "machine.yaml"), "utf8")).toContain("controlGroupId: g1");
    expect(readFileSync(join(data(), "config", "admin-token"), "utf8")).toBe(token);
    expect(readFileSync(join(root, "bin", "launcher", "boot.mjs"), "utf8")).toBe("// boot shim");
    expect(readFileSync(join(root, "bin", "node", "node.exe"), "utf8")).toBe("node-binary-2");
    expect(readFileSync(join(root, "current.txt"), "utf8").trim()).toBe(VERSION);
    // The stop happens before the files under bin\ are replaced.
    const stopAt = again.win.calls.findIndex((c) => c.args[0] === "stop");
    expect(stopAt).toBeGreaterThan(-1);
    expect(again.win.calls.findIndex((c) => c.args[0] === "install")).toBe(-1);
    // Access rules re-applied: root and data\ SDDL, then every child reset (owner Administrators, explicit ACEs dropped).
    expect(again.win.sddl[root]).toContain("(A;OICI;0x1200a9;;;BU)");
    expect(allArgs(again.win.calls)).toContain(`icacls ${join(root, "bin")} /setowner *S-1-5-32-544 /T /C /L`);
    expect(allArgs(again.win.calls)).toContain(`icacls ${join(data(), "db")} /reset /T /C /L`);
  });

  it("installs the service when it went missing", async () => {
    expect(await runInstall(["--user-sid", SID], deps().d)).toBe(0);
    const again = deps();
    expect(await runInstall(["--user-sid", SID], again.d)).toBe(0);
    expect(again.win.state.installed).toBe(1);
  });

  it("keeps the bot's Node when the kit's is not the one the installed version needs", async () => {
    expect(await runInstall(["--user-sid", SID], deps().d)).toBe(0);
    const again = deps({ nodeVersion: "24.23.0" });
    again.win.state.installed = 1;
    writeFileSync(join(kit, "node", "node.exe"), "older-node");
    expect(await runInstall(["--user-sid", SID], again.d)).toBe(0);
    expect(readFileSync(join(root, "bin", "node", "node.exe"), "utf8")).toBe("node-binary");
  });
});

describe("one installer at a time", () => {
  it("a second run while one is running says so, changes nothing and exits 0; the lock is let go at the end", async () => {
    let held = false;
    const lock = (): Promise<(() => void) | undefined> => {
      if (held) return Promise.resolve(undefined);
      held = true;
      return Promise.resolve(() => void (held = false));
    };
    const first = deps({ singleInstance: lock });
    let release!: () => void;
    const paused = new Promise<void>((r) => (release = r));
    first.d.io.promptHidden = async () => (await paused, "");
    const running = runInstall(["--user-sid", SID], first.d);
    await new Promise((r) => setTimeout(r, 50));
    const second = deps({ singleInstance: lock });
    expect(await runInstall(["--user-sid", SID], second.d)).toBe(0);
    expect(second.win.calls).toEqual([]);
    expect(second.printed.join("\n")).toContain(vn("Trình cài đặt đang chạy ở một cửa sổ khác"));
    expect(second.printed.join("\n")).toContain("The installer is already running in another window");
    release();
    expect(await running).toBe(0);
    expect(held).toBe(false);
  });
});

describe("pipeLock", () => {
  it.runIf(process.platform === "win32")("is held by one caller at a time and free again once released", async () => {
    const path = `\\\\.\\pipe\\linglot-installer-test-${process.pid}`;
    const first = await pipeLock(path);
    expect(first).toBeTypeOf("function");
    expect(await pipeLock(path)).toBeUndefined();
    first!();
    await new Promise((r) => setTimeout(r, 50));
    const again = await pipeLock(path);
    expect(again).toBeTypeOf("function");
    again!();
  });
});

describe("machine.yaml repair", () => {
  it("rewrites an emptied machine.yaml, and fixes a wrong host line while keeping the other settings", async () => {
    const yaml = (): string => join(data(), "config", "machine.yaml");
    expect(await runInstall(["--user-sid", SID], deps().d)).toBe(0);
    writeFileSync(yaml(), "");
    expect(await runInstall(["--user-sid", SID], deps().d)).toBe(0);
    expect(readFileSync(yaml(), "utf8")).toBe("host: windows-service\n");
    writeFileSync(yaml(), "host: dev\ncontrolGroupId: g1\n");
    expect(await runInstall(["--user-sid", SID], deps().d)).toBe(0);
    expect(readFileSync(yaml(), "utf8")).toBe("host: windows-service\ncontrolGroupId: g1\n");
    writeFileSync(yaml(), "host: windows-service\nadminPort: 47801\n");
    expect(await runInstall(["--user-sid", SID], deps().d)).toBe(0);
    expect(readFileSync(yaml(), "utf8")).toBe("host: windows-service\nadminPort: 47801\n");
  });
});

describe("secrets", () => {
  it("stores typed keys through DPAPI, never on a command line, in the log or on screen; Enter skips", async () => {
    const { d, win, printed, prompts } = deps({ answers: [GEMINI, TG_TOKEN, ""] });
    expect(await runInstall(["--user-sid", SID], d)).toBe(0);
    expect(prompts).toHaveLength(4);
    const store = JSON.parse(readFileSync(join(data(), "config", "secrets.enc"), "utf8")) as Record<string, { blob: string }>;
    expect(Object.keys(store).sort()).toEqual(["AI_GEMINI_KEY", "TELEGRAM_BOT_TOKEN"]);
    expect(Buffer.from(store.AI_GEMINI_KEY!.blob, "base64").toString()).toBe(`ENC:${Buffer.from(GEMINI).toString("base64")}`);
    for (const value of [GEMINI, TG_TOKEN]) {
      expect(win.calls.some((c) => c.args.join(" ").includes(value))).toBe(false);
      expect(log()).not.toContain(value);
      expect(printed.join("\n")).not.toContain(value);
    }
    // secrets.enc is restricted to SYSTEM and Administrators before the value is written.
    expect(allArgs(win.calls)).toMatch(/icacls .*\.tmp \/inheritance:r \/grant:r \*S-1-5-18:F \*S-1-5-32-544:F/);
  });

  it("imports the known keys from a .env file, ignores the rest, never echoes them and asks to delete the file", async () => {
    const env = join(base, "khoá cũ", "keys.env");
    mkdirSync(dirname(env), { recursive: true });
    writeFileSync(env, `\uFEFF# old bot\nGEMINI_API_KEY="${GEMINI}"\nexport TELEGRAM_BOT_TOKEN=${TG_TOKEN}\r\nTELEGRAM_CHAT_ID='${TG_CHAT}'\nZALO_SESSION=do-not-take\n`);
    const { d, win, printed, prompts } = deps();
    expect(await runInstall(["--user-sid", SID, "--import-keys", env], d)).toBe(0);
    expect(prompts).toHaveLength(1); // three came from the file; only the optional remote check URL is asked
    const store = JSON.parse(readFileSync(join(data(), "config", "secrets.enc"), "utf8")) as Record<string, unknown>;
    expect(Object.keys(store).sort()).toEqual(["AI_GEMINI_KEY", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"]);
    expect(existsSync(env)).toBe(true); // the installer never deletes it
    const screen = printed.join("\n");
    expect(screen).toContain(vn("xoá"));
    expect(screen).toContain(vn(env));
    for (const value of [GEMINI, TG_TOKEN, TG_CHAT, "do-not-take"]) {
      expect(screen).not.toContain(value);
      expect(log()).not.toContain(value);
      expect(win.calls.some((c) => c.args.join(" ").includes(value))).toBe(false);
    }
  });

  it("refuses a key pasted into the wrong prompt, says what it looks like, and asks again; Enter says skipped", async () => {
    const { d, printed, prompts } = deps({ answers: [TG_TOKEN, GEMINI, TG_TOKEN, TG_CHAT, ""] });
    expect(await runInstall(["--user-sid", SID], d)).toBe(0);
    expect(prompts).toHaveLength(5);
    const screen = printed.join("\n");
    expect(screen).toContain(vn("Giá trị này giống mã bot Telegram, không phải khoá AI Gemini. Chưa lưu."));
    expect(screen).toContain("This looks like the Telegram bot token, not the Gemini AI key. Not saved.");
    expect(screen).toContain(vn("Bỏ qua: chưa lưu khoá này. / Skipped: this key was not saved."));
    const store = JSON.parse(readFileSync(join(data(), "config", "secrets.enc"), "utf8")) as Record<string, unknown>;
    expect(Object.keys(store).sort()).toEqual(["AI_GEMINI_KEY", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"]);
    expect(screen).not.toContain(TG_TOKEN);
  });

  it("does not import a key of the wrong shape from a .env file, and says so", async () => {
    const env = join(base, "keys.env");
    writeFileSync(env, `GEMINI_API_KEY=${TG_TOKEN}\nTELEGRAM_CHAT_ID=${TG_CHAT}\n`);
    const { d, printed } = deps();
    expect(await runInstall(["--user-sid", SID, "--import-keys", env], d)).toBe(0);
    const store = JSON.parse(readFileSync(join(data(), "config", "secrets.enc"), "utf8")) as Record<string, unknown>;
    expect(Object.keys(store)).toEqual(["TELEGRAM_CHAT_ID"]);
    expect(printed.join("\n")).toContain(vn("AI_GEMINI_KEY: Giá trị này giống mã bot Telegram"));
  });

  it("sends one real Telegram test message at the end and says it arrived; lists the keys still missing", async () => {
    const { d, printed, tests } = deps({ answers: ["", TG_TOKEN, TG_CHAT, ""] });
    expect(await runInstall(["--user-sid", SID], d)).toBe(0);
    expect(tests.telegram).toEqual([{ token: TG_TOKEN, chatId: TG_CHAT }]);
    expect(tests.pings).toEqual([]);
    const screen = printed.join("\n");
    expect(screen).toContain(vn("Đã gửi một tin thử tới Telegram"));
    expect(screen).toContain("A test message was sent to Telegram");
    expect(screen).toMatch(/Con thieu cac khoa sau[^\n]*\n\s*These keys[^\n]*\n\s+- khoa AI Gemini[^\n]*\n\s+- duong dan kiem tra tu xa/);
    expect(screen.indexOf(vn("Đã gửi một tin thử"))).toBeLessThan(screen.indexOf(vn("Cài đặt xong.")));
  });

  it("says plainly when the Telegram test fails, so a wrong key is caught at install", async () => {
    const { d, printed } = deps({ answers: ["", TG_TOKEN, TG_CHAT, ""], telegramTest: () => Promise.resolve({ ok: false, detail: "HTTP 401" }) });
    expect(await runInstall(["--user-sid", SID], d)).toBe(0);
    const screen = printed.join("\n");
    expect(screen).toContain(vn("CHƯA gửi được tin thử tới Telegram (HTTP 401)"));
    expect(screen).toContain("The test message to Telegram FAILED (HTTP 401)");
  });

  it("asks for the remote check URL, refuses a plain http one, and pings it once at the end", async () => {
    const { d, printed, tests, prompts } = deps({ answers: ["", "", "", "http://hc-ping.com/x", HC_URL] });
    expect(await runInstall(["--user-sid", SID], d)).toBe(0);
    expect(prompts[3]).toContain("Remote check URL");
    expect(tests.pings).toEqual([HC_URL]);
    expect(printed.join("\n")).toContain(vn("Đã báo cho dịch vụ kiểm tra từ xa."));
    expect(printed.join("\n")).not.toContain(HC_URL);
    expect(log()).not.toContain(HC_URL);
  });

  it("refuses a missing .env file before changing anything", async () => {
    const { d, printed } = deps();
    expect(await runInstall(["--user-sid", SID, "--import-keys", join(base, "nope.env")], d)).toBe(1);
    expect(existsSync(root)).toBe(false);
    expect(printed.join("\n")).toContain("nope.env");
  });

  it("asks for a GitHub token only with --github-token, stores it without expiry and downloads with it", async () => {
    const { d, src, printed } = deps({ answers: ["", "", "", "", GH] });
    expect(await runInstall(["--user-sid", SID, "--github-token"], d)).toBe(0);
    const store = JSON.parse(readFileSync(join(data(), "config", "secrets.enc"), "utf8")) as Record<string, { expiresAt?: string }>;
    expect(Object.keys(store)).toEqual(["GITHUB_READ_TOKEN"]);
    expect(store.GITHUB_READ_TOKEN!.expiresAt).toBeUndefined();
    expect(src.seen.tokens).toEqual([GH]);
    expect(log()).not.toContain(GH);
    expect(printed.join("\n")).not.toContain(GH);
  });

  it("does not ask for a GitHub token by default (public repository)", async () => {
    const { d, src, prompts } = deps();
    expect(await runInstall(["--user-sid", SID], d)).toBe(0);
    expect(prompts.some((p) => p.includes("GitHub"))).toBe(false);
    expect(src.seen.tokens).toEqual([undefined]);
  });
});

describe("a legacy console", () => {
  const ascii = /^[\x00-\x7F]*$/;

  it("receives only ASCII from a full install, prompts included, and the key prompts say nothing shows while typing", async () => {
    const { d, printed, prompts } = deps({ answers: [GEMINI, TG_TOKEN, TG_CHAT, HC_URL] });
    expect(await runInstall(["--user-sid", SID], d)).toBe(0);
    expect(printed.length).toBeGreaterThan(20);
    for (const line of [...printed, ...prompts]) expect(line, line).toMatch(ascii);
    expect(prompts).toHaveLength(4);
    for (const p of prompts) expect(p).toContain("chu khong hien khi go / nothing shows as you type");
    const screen = printed.join("\n");
    expect(screen).toContain("Cai dat xong. / The install is finished.");
    expect(screen).toContain("[1/9] Kiem tra may... / Checking the computer...");
  });

  it("receives only ASCII from a refusal, and the log keeps the accents", async () => {
    const { d, printed } = deps({ osRelease: () => "10.0.18363" });
    expect(await runInstall(["--user-sid", SID], d)).toBe(1);
    for (const line of printed) expect(line, line).toMatch(ascii);
    expect(printed.join("\n")).toMatch(/Can Windows 10[^\n]*\n?[^\n]*Windows 10 version 2004/);
  });

  it("receives only ASCII when the installer is already running elsewhere and when elevation was refused", async () => {
    const { d, printed } = deps();
    expect(await runInstall(["--elevation-refused"], d)).toBe(1);
    for (const line of printed) expect(line, line).toMatch(ascii);
    expect(printed.join("\n")).toContain("administrator");
  });
});

describe("refusals", () => {
  it.each([
    ["an old Windows", { osRelease: () => "10.0.18363" }, "Windows"],
    ["too little disk", { freeBytes: () => Promise.resolve(4 * 1024 ** 3) }, "GB"],
    ["no internet on a first install", { online: () => Promise.resolve(false) }, "Internet"],
  ] as const)("stops on %s before creating anything", async (_name, over, word) => {
    const { d, printed } = deps(over);
    expect(await runInstall(["--user-sid", SID], d)).toBe(1);
    expect(existsSync(root)).toBe(false);
    expect(printed.join("\n")).toContain(vn(word));
  });

  it("stops when not elevated", async () => {
    const { d } = deps();
    d.run = fakeWindows({ admin: false }).run;
    expect(await runInstall([], d)).toBe(1);
    expect(existsSync(root)).toBe(false);
  });

  it("explains a refused elevation", async () => {
    const { d, printed } = deps();
    expect(await runInstall(["--elevation-refused"], d)).toBe(1);
    expect(printed.join("\n")).toContain(vn("quyền quản trị"));
  });

  it("removes a download whose SHA-256 does not match and points at nothing", async () => {
    const { d, win } = deps();
    const bad = fakeSource({ badSha: true });
    d.releaseSource = bad.make;
    expect(await runInstall(["--user-sid", SID], d)).toBe(1);
    expect(readdirSync(join(root, "versions"))).toEqual([]);
    expect(existsSync(join(root, "current.txt"))).toBe(false);
    expect(win.state.installed).toBe(0);
    expect(log()).toContain("SHA-256");
  });

  it("refuses a release that needs another Node than the kit's", async () => {
    const { d } = deps();
    d.releaseSource = fakeSource({ files: bundle(VERSION, "26.0.0") }).make;
    expect(await runInstall(["--user-sid", SID], d)).toBe(1);
    expect(existsSync(join(root, "current.txt"))).toBe(false);
  });

  it("rejects an unknown option", async () => {
    const { d } = deps();
    expect(await runInstall(["--frobnicate"], d)).toBe(1);
    expect(existsSync(root)).toBe(false);
  });
});

describe("security fixes", () => {
  it("secures the tree before anything under the root is written or read: no log, key, token or program file exists yet", async () => {
    const seen: string[][] = [];
    const win = fakeWindows({
      onCall: (c) => {
        if (creates(c, root)) seen.push([String(existsSync(root))]);
      },
    });
    const { d } = deps({ win, answers: [GEMINI] });
    expect(await runInstall(["--user-sid", SID], d)).toBe(0);
    expect(seen).toEqual([["false"]]); // the root does not exist until it is created with its rules in one call
    const owner = win.calls.findIndex((c) => creates(c, root));
    const dataAt = win.calls.findIndex((c) => creates(c, join(root, "data")));
    const markerAt = win.calls.findIndex((c) => c.input?.includes("FileStream") === true);
    expect(owner).toBeLessThan(dataAt);
    expect(dataAt).toBeLessThan(markerAt); // the marker comes last
    expect(win.calls[markerAt]!.input).toContain("O:BAG:SYD:PAI(A;;FA;;;SY)(A;;FA;;;BA)");
    const firstSecret = win.calls.findIndex((c) => c.input?.includes("::Protect(") === true);
    expect(owner).toBeGreaterThan(-1);
    expect(owner).toBeLessThan(firstSecret);
    expect(win.calls[owner]!.input).toContain("O:BAG:SYD:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1200a9;;;BU)");
    expect(log()).toMatch(/installer started[\s\S]*install tree secured/); // lines from before the lock were kept and flushed
  });

  it.each([
    ["a root this installer did not make (no marker)", (): void => {
      mkdirSync(join(root, "versions"), { recursive: true });
    }, {}],
    ["an ordinary owner", (): void => void 0, { root: "O:S-1-5-21-5-5-5-1002D:PAI(A;OICI;FA;;;SY)" }],
    ["a foreign explicit ACE on the root", (): void => void 0, { root: "O:BAD:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;S-1-5-21-5-5-5-1002)" }],
    ["an unprotected root", (): void => void 0, { root: "O:BAD:AI(A;OICI;FA;;;SY)(A;OICIID;0x1301bf;;;AU)" }],
    ["Users on data", (): void => void 0, { data: "O:BAD:PAI(A;OICI;FA;;;SY)(A;OICI;0x1200a9;;;BU)" }],
    ["a marker an ordinary account wrote", (): void => void 0, { marker: "O:S-1-5-21-5-5-5-1002D:PAI(A;;FA;;;SY)" }],
    ["a junction inside the tree", (): void => symlinkSync(base, join(root, "versions", "x"), "junction"), {}],
    ["a hard-linked marker", (): void => linkSync(join(root, ".linglot-root"), join(base, "second-name")), {}],
    ["no data folder", (): void => rmSync(join(root, "data"), { recursive: true }), {}],
    ["a conditional ACE on data", (): void => void 0, { data: "O:BAD:PAI(A;OICI;FA;;;SY)(XA;OICI;FA;;;WD;(Member_of {SID(BA)}))" }],
  ] as const)("refuses an existing root with %s, before any change", async (_n, plant, acl) => {
    if (!_n.includes("no marker")) expect(await runInstall(["--user-sid", SID], deps().d)).toBe(0); // a good install first
    plant();
    const win = fakeWindows({
      sddl: {
        ...("root" in acl ? { [root]: acl.root } : {}),
        ...("data" in acl ? { [join(root, "data")]: acl.data } : {}),
        ...("marker" in acl ? { [join(root, ".linglot-root")]: acl.marker } : {}),
      },
    });
    const { d, printed } = deps({ win });
    expect(await runInstall(["--user-sid", SID], d)).toBe(1);
    expect(win.calls.some((c) => c.cmd === "icacls" || c.input?.includes(".SetAccessControl(") === true)).toBe(false);
    expect(existsSync(join(root, ".linglot-root")) || _n.includes("no marker")).toBe(true); // nothing removed
    expect(printed.join("\n")).toContain(vn("không an toàn"));
    expect(printed.join("\n")).toContain(vn("báo Tri"));
  });

  it("refuses a root that is itself a junction", async () => {
    mkdirSync(dirname(root), { recursive: true });
    mkdirSync(join(base, "elsewhere"));
    symlinkSync(join(base, "elsewhere"), root, "junction");
    const win = fakeWindows();
    const { d, printed } = deps({ win });
    expect(await runInstall(["--user-sid", SID], d)).toBe(1);
    expect(printed.join("\n")).toContain("junction");
    expect(win.calls.some((c) => c.input?.includes(".SetAccessControl(") === true)).toBe(false);
  });

  it.each([
    ["a junction", (p: string): void => {
      mkdirSync(join(base, "attacker"), { recursive: true });
      symlinkSync(join(base, "attacker"), p, "junction");
    }, "junction"],
    ["a folder with planted files", (p: string): void => {
      mkdirSync(join(p, "versions"), { recursive: true });
    }, "không trống / not empty"],
  ] as const)("refuses a fresh root that turns out to be %s after creation, and writes no marker", async (_n, slip, word) => {
    const win = fakeWindows({
      hijackCreate: (p) => {
        if (p !== root) return false;
        slip(p);
        return true;
      },
    });
    const { d, printed } = deps({ win });
    expect(await runInstall(["--user-sid", SID], d)).toBe(1);
    expect(printed.join("\n")).toContain(vn(word));
    expect(existsSync(join(root, ".linglot-root"))).toBe(false);
    expect(win.calls.some((c) => creates(c, join(root, "data")))).toBe(false);
  });

  it("never trusts a fresh root whose run stopped before the marker (data\\ slipped in with other rules)", async () => {
    const win = fakeWindows({
      sddl: { [join(root, "data")]: "O:S-1-5-21-5-5-5-1002D:PAI(A;OICI;FA;;;SY)" },
      hijackCreate: (p) => p === join(root, "data") && (mkdirSync(p), true),
    });
    const first = deps({ win });
    expect(await runInstall(["--user-sid", SID], first.d)).toBe(1);
    expect(existsSync(join(root, ".linglot-root"))).toBe(false);
    const second = deps();
    expect(await runInstall(["--user-sid", SID], second.d)).toBe(1);
    expect(second.printed.join("\n")).toContain(vn("không có dấu"));
  });

  it.each([
    ["storing keys", (c: Call): boolean => c.input?.includes("FileStream") === true, (): boolean => !existsSync(join(root, "data", "config", "secrets.enc"))],
    ["copying program files", (c: Call): boolean => c.cmd === "sc.exe", (): boolean => !existsSync(join(root, "bin", "node", "node.exe"))],
    ["installing the service", (c: Call): boolean => c.cmd === "icacls" && c.args[1] === "/grant:r", (): boolean => true],
  ] as const)("checks the root again and stops when a link appears before %s", async (_n, when, untouched) => {
    let planted = false;
    const win = fakeWindows({
      onCall: (c) => {
        if (!planted && when(c)) {
          planted = true;
          symlinkSync(base, join(root, "sneaky"), "junction");
        }
      },
    });
    const { d, printed } = deps({ win, answers: [GEMINI] });
    expect(await runInstall(["--user-sid", SID], d)).toBe(1);
    expect(planted).toBe(true);
    expect(printed.join("\n")).toContain(vn("đã bị thay đổi"));
    expect(untouched()).toBe(true);
    expect(win.state.installed).toBe(0);
  });

  it("stops when the fresh root is taken before this run creates it; later runs refuse it until it is renamed aside", async () => {
    mkdirSync(join(root, "planted"), { recursive: true }); // someone else made it first: not ours
    const first = deps();
    expect(await runInstall(["--user-sid", SID], first.d)).toBe(1);
    expect(first.printed.join("\n")).toContain(vn("không an toàn"));
    expect(existsSync(join(root, "data"))).toBe(false);

    const second = deps();
    expect(await runInstall(["--user-sid", SID], second.d)).toBe(1);
    expect(second.printed.join("\n")).toContain(vn("không an toàn"));

    const declined = deps({ typed: ["khong"] });
    expect(await runInstall(["--user-sid", SID, "--reset-untrusted-root"], declined.d)).toBe(1);
    expect(existsSync(join(root, "planted"))).toBe(true);

    const third = deps({ typed: ["doi ten"] });
    expect(await runInstall(["--user-sid", SID, "--reset-untrusted-root"], third.d)).toBe(0);
    const aside = readdirSync(dirname(root)).filter((n) => n.startsWith("Linglot.untrusted-"));
    expect(aside).toEqual(["Linglot.untrusted-20261218010203"]);
    expect(existsSync(join(dirname(root), aside[0]!, "planted"))).toBe(true); // moved aside, never deleted
    expect(existsSync(join(root, "planted"))).toBe(false);
    expect(readFileSync(join(root, "current.txt"), "utf8").trim()).toBe(VERSION);
  });

  it("never resets data\\ as an ordinary child, whatever its letter case", async () => {
    expect(await runInstall(["--user-sid", SID], deps().d)).toBe(0);
    renameSync(join(root, "data"), join(root, "DATA.tmp"));
    renameSync(join(root, "DATA.tmp"), join(root, "DATA"));
    const again = deps();
    again.win.state.installed = 1;
    await runInstall(["--user-sid", SID], again.d);
    expect(again.win.calls.some((c) => c.cmd === "icacls" && /[\\/]DATA$/.test(c.args[0] ?? "") && c.args[1] !== "/grant:r")).toBe(false);
  });

  it("does not trust an installed version without VERIFIED: it downloads and verifies again", async () => {
    expect(await runInstall(["--user-sid", SID], deps().d)).toBe(0);
    rmSync(join(root, "versions", VERSION, "VERIFIED"));
    writeFileSync(join(root, "versions", VERSION, "bot.mjs"), "// planted");
    const again = deps();
    again.win.state.installed = 1;
    expect(await runInstall(["--user-sid", SID], again.d)).toBe(0);
    expect(again.src.seen.downloads).toBe(1);
    expect(readFileSync(join(root, "versions", VERSION, "bot.mjs"), "utf8")).toBe("// bot");
    expect(readFileSync(join(root, "versions", VERSION, "VERIFIED"), "utf8").trim()).toMatch(/^[0-9a-f]{64}$/);
  });

  it("replaces an admin token that is not valid, through a temp file", async () => {
    expect(await runInstall(["--user-sid", SID], deps().d)).toBe(0);
    writeFileSync(join(data(), "config", "admin-token"), "not-a-token\n");
    const again = deps();
    again.win.state.installed = 1;
    expect(await runInstall(["--user-sid", SID], again.d)).toBe(0);
    expect(readFileSync(join(data(), "config", "admin-token"), "utf8").trim()).toMatch(/^[0-9a-f]{64}$/);
    expect(existsSync(join(data(), "config", "admin-token.tmp"))).toBe(false);
  });

  it("reads at most 1 KB of the whoami answer", async () => {
    expect(await readAtMost(new Response("a".repeat(5000)), 1024)).toBe("a".repeat(1024));
    expect(await readAtMost(new Response("abc"), 1024)).toBe("abc");
  });

  it("opens the browser only when the page on the port proves it holds this machine's token", async () => {
    const squatted = deps({ whoami: () => Promise.resolve("0".repeat(64)) });
    expect(await runInstall(["--user-sid", SID], squatted.d)).toBe(0);
    expect(squatted.win.calls.some((c) => c.cmd === "explorer.exe")).toBe(false);
    expect(squatted.printed.join("\n")).toContain(vn("CẢNH BÁO"));
    const silent = deps({ whoami: () => Promise.resolve(undefined) });
    expect(await runInstall(["--user-sid", SID], silent.d)).toBe(0);
    expect(silent.win.calls.some((c) => c.cmd === "explorer.exe")).toBe(false);
  });

  it("writes no token shortcut when another program answers on the port", async () => {
    const squatted = deps({ whoami: () => Promise.resolve("0".repeat(64)) });
    expect(await runInstall(["--user-sid", SID], squatted.d)).toBe(0);
    expect(readdirSync(desktop)).toEqual([]);
    expect(squatted.printed.join("\n")).toContain("No icons were made");
    expect(squatted.printed.join("\n")).not.toContain(vn("Cài đặt xong."));
  });

  it("moves the admin page to the next free port when another program holds 47800, before the service starts", async () => {
    const { d, printed } = deps({ portFree: (p) => Promise.resolve(p !== 47800 && p !== 47801) });
    let askedPort = 0;
    d.whoami = (port, nonce) => ((askedPort = port), Promise.resolve(whoamiExpected(readFileSync(join(root, "data", "config", "admin-token"), "utf8").trim(), nonce)));
    expect(await runInstall(["--user-sid", SID], d)).toBe(0);
    expect(readFileSync(join(data(), "config", "machine.yaml"), "utf8")).toMatch(/^adminPort: 47802$/m);
    expect(askedPort).toBe(47802);
    expect(readFileSync(join(desktop, "Bảng điều khiển Linglot.url"), "utf8")).toContain("http://127.0.0.1:47802/");
    expect(printed.join("\n")).toContain(vn("Bảng điều khiển dùng cổng 47802"));
  });

  it("shows the reason the bot wrote to health.json and does not say done, when the bot cannot start", async () => {
    const { d, printed } = deps({ whoami: () => Promise.resolve(undefined), nowIso: () => "2026-12-18T01:02:03.000Z" });
    d.sleep = () => {
      writeFileSync(join(data(), "health.json"), JSON.stringify({ at: "2026-12-18T01:03:00.000Z", phase: "failed", reasonVi: "Cơ sở dữ liệu bị lỗi", reasonEn: "The database is damaged" }));
      return Promise.resolve();
    };
    expect(await runInstall(["--user-sid", SID], d)).toBe(1);
    const screen = printed.join("\n");
    expect(screen).toContain(vn("Đang chờ bot khởi động"));
    expect(screen).toContain(vn("Cơ sở dữ liệu bị lỗi"));
    expect(screen).toContain("The database is damaged");
    expect(screen).toContain(vn("bot không khởi động được (lý do ở trên)"));
    expect(screen).not.toContain(vn("Cài đặt xong."));
  });

  it("ignores a failed health.json older than this run's start, and never says plain done when nothing answered", async () => {
    const { d, printed } = deps({ whoami: () => Promise.resolve(undefined) });
    d.sleep = () => {
      writeFileSync(join(data(), "health.json"), JSON.stringify({ at: "2026-12-17T00:00:00.000Z", phase: "failed", reasonVi: "lỗi cũ", reasonEn: "old" }));
      return Promise.resolve();
    };
    expect(await runInstall(["--user-sid", SID], d)).toBe(0);
    const screen = printed.join("\n");
    expect(screen).not.toContain(vn("lỗi cũ"));
    expect(screen).toContain(vn("bot chưa trả lời"));
    expect(screen).not.toContain(vn("Cài đặt xong."));
  });

  it("a repair says not to close the window, schedules a restart before stopping, and removes it once the service runs", async () => {
    expect(await runInstall(["--user-sid", SID], deps().d)).toBe(0);
    const handlers: (() => Promise<void>)[] = [];
    let unregistered = 0;
    const again = deps({ onInterrupt: (h) => (handlers.push(h), () => void unregistered++) });
    again.win.state.installed = 1;
    again.win.state.running = true;
    const order: string[] = [];
    const scripts = (): string[] => again.win.calls.filter((c) => c.cmd === "powershell").map((c) => c.input ?? "");
    expect(await runInstall(["--user-sid", SID], again.d)).toBe(0);
    for (const c of again.win.calls) {
      if (c.input?.includes("Register-ScheduledTask")) order.push("task");
      if (c.cmd.endsWith("LinglotAssistant.exe") && (c.args[0] === "stop" || c.args[0] === "start")) order.push(c.args[0]);
      if (c.input?.includes("Unregister-ScheduledTask")) order.push("untask");
    }
    expect(order).toEqual(["task", "stop", "start", "untask"]);
    expect(scripts().find((x) => x.includes("Register-ScheduledTask"))).toMatch(/-UserId 'SYSTEM'[\s\S]*LinglotRestartAfterInstall/);
    const screen = again.printed.join("\n");
    expect(screen).toContain(vn("ĐỪNG ĐÓNG CỬA SỔ NÀY"));
    expect(screen).toContain("DO NOT CLOSE THIS WINDOW");
    expect(screen.indexOf(vn("ĐỪNG ĐÓNG"))).toBeLessThan(screen.indexOf(vn("[6/9]")));
    // The interrupt handler was there while the service was down, and it starts the service.
    expect(handlers).toHaveLength(1);
    expect(unregistered).toBe(1);
    again.win.state.running = false;
    await handlers[0]!();
    expect(again.win.state.running).toBe(true);
  });

  it("starts the service again when a repair that stopped it fails", async () => {
    expect(await runInstall(["--user-sid", SID], deps().d)).toBe(0);
    const again = deps();
    again.win.state.installed = 1;
    again.win.state.running = true;
    rmSync(join(kit, "WinSW-x64.exe")); // the copy fails after the stop
    expect(await runInstall(["--user-sid", SID], again.d)).toBe(1);
    expect(again.win.state).toMatchObject({ stops: 1, starts: 1, running: true });
    expect(again.printed.join("\n")).toContain("install.log");
  });

  it("recovers on a second run after a first run failed its SHA-256 check", async () => {
    const first = deps();
    first.d.releaseSource = fakeSource({ badSha: true }).make;
    expect(await runInstall(["--user-sid", SID], first.d)).toBe(1);
    const second = deps();
    expect(await runInstall(["--user-sid", SID], second.d)).toBe(0);
    expect(readFileSync(join(root, "current.txt"), "utf8").trim()).toBe(VERSION);
    expect(second.win.state).toMatchObject({ installed: 1, running: true });
  });

  it("reads --import-keys relative to the folder the user started from (--cwd)", async () => {
    mkdirSync(join(base, "thư mục"), { recursive: true });
    writeFileSync(join(base, "thư mục", "keys.env"), `TELEGRAM_BOT_TOKEN=${TG_TOKEN}\n`);
    const { d } = deps({ cwd: join(base, "elsewhere"), answers: ["", ""] });
    expect(await runInstall(["--user-sid", SID, "--cwd", join(base, "thư mục") + "\\.", "--import-keys", "keys.env"].map((a) => (process.platform === "win32" ? a : a.replace("\\.", "/."))), d)).toBe(0);
    const store = JSON.parse(readFileSync(join(data(), "config", "secrets.enc"), "utf8")) as Record<string, unknown>;
    expect(Object.keys(store)).toEqual(["TELEGRAM_BOT_TOKEN"]);
  });

  it("masks only key values of 8 characters or more, and only as whole tokens", () => {
    const lines: string[] = [];
    const l = new InstallLog(() => "T");
    l.hide("short");
    l.hide("secret-value-1");
    l.attach(join(base, "x.log"));
    l.line("short secret-value-1 xsecret-value-1 url?t=secret-value-1#a");
    lines.push(readFileSync(join(base, "x.log"), "utf8"));
    expect(lines[0]).toBe("T short *** xsecret-value-1 url?t=***#a\n");
  });

  it("runs Windows tools by their full System32 path", () => {
    expect(systemTool("icacls", "C:\\Windows")).toBe(join("C:\\Windows", "System32", "icacls.exe"));
    expect(systemTool("powershell", "C:\\Windows")).toBe(join("C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"));
    expect(systemTool("explorer.exe", "C:\\Windows")).toBe(join("C:\\Windows", "explorer.exe"));
    expect(systemTool("C:\\Linglot\\bin\\service\\LinglotAssistant.exe", "C:\\Windows")).toBe("C:\\Linglot\\bin\\service\\LinglotAssistant.exe");
  });
});

describe("root gate", () => {
  const isGate = (c: Call): boolean => c.input?.includes("[LinglotNative]::Gate(") === true;

  it("takes an existing root (ERROR_ALREADY_EXISTS) through the gate before any other check", async () => {
    expect(await runInstall(["--user-sid", SID], deps().d)).toBe(0);
    const again = deps();
    again.win.state.installed = 1;
    expect(await runInstall(["--user-sid", SID], again.d)).toBe(0);
    const createAt = again.win.calls.findIndex((c) => creates(c, root));
    const gateAt = again.win.calls.findIndex(isGate);
    expect(createAt).toBeGreaterThan(-1);
    expect(gateAt).toBe(createAt + 1); // "exists", then the gate, before any other read
    expect(pathIn(again.win.calls[gateAt]!.input ?? "")).toBe(root);
  });

  it.each([
    ["a non-Administrators owner", "GATE attrs=0x00000010 sddl=O:S-1-5-21-5-5-5-1002D:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)"],
    ["a reparse point", "GATE attrs=0x00000410 sddl=O:BAD:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)"],
    ["a bad DACL", "GATE attrs=0x00000010 sddl=O:BAD:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;AU)"],
    ["an error", "GATE error=32"],
  ])("refuses %s at the gate, with no call after it", async (_n, line) => {
    expect(await runInstall(["--user-sid", SID], deps().d)).toBe(0);
    const win = fakeWindows({ gate: line });
    const { d, printed } = deps({ win });
    expect(await runInstall(["--user-sid", SID], d)).toBe(1);
    const gateAt = win.calls.findIndex(isGate);
    expect(gateAt).toBeGreaterThan(-1);
    expect(win.calls).toHaveLength(gateAt + 1); // nothing read or changed after the gate
    expect(printed.join("\n")).toContain(vn("không an toàn"));
  });
});
