import { PassThrough, Writable } from "node:stream";
import type { CommandOptions } from "@linglot/host";
import { describe, expect, it } from "vitest";
import { parseEnvKeys, promptHidden } from "./keys.js";
import { urlFileText, userDesktop } from "./shortcuts.js";

describe("parseEnvKeys", () => {
  it("maps the known names, strips quotes and export, and skips everything else", () => {
    const keys = parseEnvKeys('\uFEFF# c\nGEMINI_API_KEY = "a b"\r\nexport TELEGRAM_CHAT_ID=\'-1\'\nTELEGRAM_BOT_TOKEN=\nOTHER=x\nnot a line\n');
    expect([...keys]).toEqual([["AI_GEMINI_KEY", "a b"], ["TELEGRAM_CHAT_ID", "-1"]]);
  });
});

function sink(): Writable & { text: string } {
  const w = new Writable({ write: (c: Buffer, _e, cb) => ((w.text += c.toString()), cb()) }) as Writable & { text: string };
  w.text = "";
  return w;
}

describe("promptHidden", () => {
  it("reads a console in raw mode without echoing, with Backspace, and leaves raw mode", async () => {
    const tty = Object.assign(new PassThrough(), { isTTY: true, modes: [] as boolean[], setRawMode(on: boolean) { tty.modes.push(on); } });
    const out = sink();
    const p = promptHidden("Khoá", tty, out);
    tty.write("sekret");
    tty.write("x\u007f\r");
    expect(await p).toBe("sekret");
    expect(tty.modes).toEqual([true, false]);
    expect(out.text).toBe("Khoá: \n");
  });

  it("rejects on Ctrl+C", async () => {
    const tty = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => undefined });
    const p = promptHidden("Khoá", tty, sink());
    tty.write("ab\u0003");
    await expect(p).rejects.toThrow("Ctrl+C");
  });

  it("reads piped lines one question at a time", async () => {
    const pipe = new PassThrough();
    pipe.write("one\r\ntwo\n");
    expect(await promptHidden("A", pipe, sink())).toBe("one");
    expect(await promptHidden("B", pipe, sink())).toBe("two");
  });
});

describe("shortcuts", () => {
  it("writes an Internet Shortcut with CRLF", () => {
    expect(urlFileText("http://127.0.0.1:47800/")).toBe("[InternetShortcut]\r\nURL=http://127.0.0.1:47800/\r\n");
  });

  it("resolves the desktop from the user's hive by SID (script on stdin, base64 answer) and refuses a bad SID", async () => {
    const seen: (CommandOptions | undefined)[] = [];
    const run = (_cmd: string, _args: string[], o?: CommandOptions) => {
      seen.push(o);
      return Promise.resolve({ code: 0, stdout: Buffer.from("D:\\Người dùng\\Desktop").toString("base64"), stderr: "" });
    };
    expect(await userDesktop(run, "S-1-5-21-1-2-3-1001")).toBe("D:\\Người dùng\\Desktop");
    expect(seen[0]?.input).toContain("HKEY_USERS\\' + $sid");
    expect(seen[0]?.input).toContain("$sid = 'S-1-5-21-1-2-3-1001'");
    expect(await userDesktop(run, "S-1-5-21'; Remove-Item C:\\")).toBeUndefined();
    expect(seen).toHaveLength(1);
    const failing = () => Promise.resolve({ code: 3, stdout: "", stderr: "" });
    expect(await userDesktop(failing, "S-1-5-21-1-2-3-1001")).toBeUndefined();
  });
});

