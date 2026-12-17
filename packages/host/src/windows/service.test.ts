import { existsSync, mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeRun } from "../fake.test-helper.js";
import { quoteArg, winswXml, WinswService } from "./service.js";

const opts = { name: "LinglotAssistant", display: "Linglot Assistant", exe: "C:\\Linglot Test\\bin\\node\\node.exe", args: ["C:\\Linglot Test\\dữ liệu\\boot.js", "--serve"] } as const;

describe("winswXml", () => {
  const xml = winswXml({ ...opts, args: [...opts.args] });
  it("restarts after 10, 30 and 60 seconds and resets after an hour", () => {
    expect(xml).toContain('<onfailure action="restart" delay="10 sec"/>');
    expect(xml).toContain('<onfailure action="restart" delay="30 sec"/>');
    expect(xml).toContain('<onfailure action="restart" delay="60 sec"/>');
    expect(xml).toContain("<resetfailure>1 hour</resetfailure>");
    expect(xml).toContain("<startmode>Automatic</startmode>");
    expect(xml).toContain('<log mode="roll-by-size">');
    expect(xml).toContain("<id>LinglotAssistant</id>");
    expect(xml).toContain("<name>Linglot Assistant</name>");
  });
  it("uses the absolute node path and quotes arguments with spaces", () => {
    expect(xml).toContain("<executable>C:\\Linglot Test\\bin\\node\\node.exe</executable>");
    expect(xml).toContain('<arguments>&quot;C:\\Linglot Test\\dữ liệu\\boot.js&quot; --serve</arguments>');
  });
});

describe("winswXml escaping", () => {
  it("escapes & < \" ' in paths", () => {
    const xml = winswXml({ ...opts, exe: "C:\\A&B <x>\\node.exe", args: ["C:\\it's \"q\"\\boot.js"] });
    expect(xml).toContain("<executable>C:\\A&amp;B &lt;x&gt;\\node.exe</executable>");
    expect(xml).toContain("it&apos;s");
    expect(xml).not.toMatch(/<executable>[^<]*[&"'](?!amp;|lt;|gt;|quot;|apos;)/);
  });
});

describe("quoteArg (CommandLineToArgvW rules)", () => {
  it.each([
    ["plain", "plain"],
    ["", '""'],
    ["C:\\a b\\c", '"C:\\a b\\c"'],
    ["C:\\a b\\", '"C:\\a b\\\\"'],
    ['say "hi"', '"say \\"hi\\""'],
    ['a b\\"c', '"a b\\\\\\"c"'],
    ["C:\\dir\\", "C:\\dir\\"],
  ])("%s", (input, expected) => {
    expect(quoteArg(input)).toBe(expected);
  });
});

describe("WinswService", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "Linglot Test dữ liệu "));
    mkdirSync(join(dir, "service"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const exe = (): string => join(dir, "service", "LinglotAssistant.exe");

  it("writes the XML beside the exe, then installs through WinSW", async () => {
    const run = fakeRun(() => ({}));
    await new WinswService(exe(), run).install({ ...opts, args: [...opts.args] });
    expect(readFileSync(join(dir, "service", "LinglotAssistant.xml"), "utf8")).toContain("<onfailure");
    expect(run.calls.map((c) => [c.cmd, c.args])).toEqual([[exe(), ["install"]]]);
  });

  it("maps verbs and disables through sc.exe", async () => {
    const run = fakeRun(() => ({}));
    const s = new WinswService(exe(), run);
    await s.start();
    await s.stop();
    await s.uninstall();
    await s.disable();
    expect(run.calls.map((c) => c.args)).toEqual([["start"], ["stop"], ["uninstall"], ["config", "LinglotAssistant", "start=", "disabled"]]);
    expect(run.calls[3]!.cmd).toBe("sc.exe");
  });

  it("throws when WinSW fails", async () => {
    const s = new WinswService(exe(), fakeRun(() => ({ code: 5, stderr: "denied" })));
    await expect(s.start()).rejects.toThrow(/denied/);
  });

  it.each([["Started", "running"], ["Stopped", "stopped"], ["NonExistent", "missing"]] as const)("reads WinSW status %s", async (out, expected) => {
    writeFileSync(exe(), "");
    expect(existsSync(exe())).toBe(true);
    expect(await new WinswService(exe(), fakeRun(() => ({ stdout: `${out}\n` }))).status()).toBe(expected);
  });

  it("falls back to sc.exe query state codes", async () => {
    const q = (state: string) => new WinswService(exe(), fakeRun((cmd) => (cmd === "sc.exe" ? { stdout: `SERVICE_NAME: LinglotAssistant\n        TYPE               : 10  WIN32_OWN_PROCESS\n        STATE              : ${state}  X` } : {})));
    expect(await q("4").status()).toBe("running");
    expect(await q("1").status()).toBe("stopped");
    const gone = new WinswService(exe(), fakeRun(() => ({ code: 1060, stdout: "[SC] EnumQueryServicesStatus:OpenService FAILED 1060" })));
    expect(await gone.status()).toBe("missing");
    expect(await q("3").status()).toBe("stopping");
    const denied = new WinswService(exe(), fakeRun(() => ({ code: 5, stdout: "[SC] OpenService FAILED 5" })));
    expect(await denied.status()).toBe("unknown");
  });
});
