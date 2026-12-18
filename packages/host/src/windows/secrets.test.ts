import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { existsSync, writeFileSync, mkdirSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeDpapi, fakeRun } from "../fake.test-helper.js";
import { FileSecretStore } from "../files.js";
import { SecretUnreadableError } from "../types.js";
import { dpapiCodec, protectSecretsFile } from "./secrets.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "Linglot Test dữ liệu "));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const make = (run = fakeDpapi(), problems: Error[] = []) => ({
  run,
  problems,
  store: new FileSecretStore(join(dir, "config", "secrets.enc"), dpapiCodec(run), () => "2026-12-18T00:00:00.000Z", {
    protect: (p) => protectSecretsFile(run, p),
    onProblem: (e) => problems.push(e),
  }),
});

describe("DPAPI secret store", () => {
  it("passes the value on stdin, never in arguments", async () => {
    const { run, store } = make();
    await store.set("AI_GEMINI_KEY", "sekrit-value-ă");
    const call = run.calls.find((x) => x.cmd === "powershell")!;
    expect(call.cmd).toBe("powershell");
    expect(call.args).toEqual(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "-"]);
    expect(JSON.stringify(call.args)).not.toContain("sekrit");
    expect(call.o?.input).toContain("DataProtectionScope]::LocalMachine");
    expect(call.o?.input).toContain("Add-Type -AssemblyName System.Security");
    expect(call.o?.input).not.toContain("sekrit-value");
    expect(call.o?.input?.endsWith("\n\n")).toBe(true); // -Command - runs a pending statement only after a blank line
  });

  it("round-trips, lists, and stores only protected blobs in the file", async () => {
    const { store } = make();
    await store.set("SMTP_URL", "smtp://u:p@host");
    await store.set("AI_GROQ_KEY", "gsk-1");
    expect(await store.get("SMTP_URL")).toBe("smtp://u:p@host");
    expect(await store.get("MISSING")).toBeUndefined();
    expect(await store.list()).toEqual(["AI_GROQ_KEY", "SMTP_URL"]);
    const file = readFileSync(join(dir, "config", "secrets.enc"), "utf8");
    expect(file).not.toContain("smtp://");
    expect(file).not.toContain("gsk-1");
    expect(readdirSync(join(dir, "config")).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("records setAt and an optional expiry", async () => {
    const { store } = make();
    await store.set("GITHUB_READ_TOKEN", "t", { expiresAt: "2027-03-01T00:00:00.000Z" });
    await store.set("TELEGRAM_CHAT_ID", "42");
    expect(await store.meta("GITHUB_READ_TOKEN")).toEqual({ setAt: "2026-12-18T00:00:00.000Z", expiresAt: "2027-03-01T00:00:00.000Z" });
    expect(await store.meta("TELEGRAM_CHAT_ID")).toEqual({ setAt: "2026-12-18T00:00:00.000Z" });
    expect(await store.meta("NOPE")).toBeUndefined();
  });

  it("keeps every value when sets run at the same time", async () => {
    const { store } = make();
    await Promise.all(["A_ONE", "A_TWO", "A_THREE"].map((n) => store.set(n, n.toLowerCase())));
    expect((await store.list()).length).toBe(3);
  });

  it("rejects bad names and surfaces PowerShell failures", async () => {
    const { store } = make();
    await expect(store.set("bad name; rm", "x")).rejects.toThrow(/Invalid secret name/);
    const failing = make(fakeRun(() => ({ code: 1, stderr: "boom" })));
    await expect(failing.store.set("SMTP_URL", "x")).rejects.toThrow(/DPAPI call failed/);
    // Exit 0 with nothing printed means the script never ran: a failure, never an empty blob.
    const silent = make(fakeRun(() => ({ code: 0, stdout: "" })));
    await expect(silent.store.set("SMTP_URL", "x")).rejects.toThrow(/no answer/);
  });

  it("restricts the file to SYSTEM and Administrators on every write, before it replaces the old one", async () => {
    const { run, store } = make();
    await store.set("SMTP_URL", "x");
    await store.set("AI_GROQ_KEY", "y");
    const icacls = run.calls.filter((x) => x.cmd === "icacls");
    expect(icacls).toHaveLength(2);
    expect(icacls[0]!.args.slice(1)).toEqual(["/inheritance:r", "/grant:r", "*S-1-5-18:F", "*S-1-5-32-544:F"]);
    expect(icacls[0]!.args[0]).toMatch(/\.tmp$/);
  });

  it("does not leave the secret behind when icacls fails", async () => {
    const run = fakeRun((cmd, _a, o) => (cmd === "icacls" ? { code: 5 } : { stdout: o?.input?.includes("::Protect(") ? "QUJD" : "" }));
    const { store } = make(run);
    await expect(store.set("SMTP_URL", "x")).rejects.toThrow(/restrict/);
    expect(existsSync(join(dir, "config", "secrets.enc"))).toBe(false);
    expect(readdirSync(join(dir, "config")).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });
});

describe("unreadable secrets", () => {
  const file = (): string => join(dir, "config", "secrets.enc");
  const seed = (text: string): void => {
    mkdirSync(join(dir, "config"), { recursive: true });
    writeFileSync(file(), text);
  };

  it("get returns undefined for an undecryptable blob, logs a Vietnamese error, meta says unreadable", async () => {
    const failDecode = fakeRun((_c, _a, o) => (o?.input?.includes("::Unprotect(") ? { code: 1, stderr: "Key not valid for use in specified state" } : { stdout: "QUJD" }));
    const { store, problems } = make(failDecode);
    await store.set("SMTP_URL", "x");
    expect(await store.get("SMTP_URL")).toBeUndefined();
    expect(await store.meta("SMTP_URL")).toMatchObject({ unreadable: true, setAt: "2026-12-18T00:00:00.000Z" });
    const err = problems[0] as SecretUnreadableError;
    expect(err).toBeInstanceOf(SecretUnreadableError);
    expect(err.messageVi).toBe("Không đọc được khoá SMTP_URL (có thể đã chuyển máy hoặc tệp hỏng). Hãy nhập lại ở Bảng điều khiển, mục Cài đặt.");
    expect(await store.list()).toEqual(["SMTP_URL"]);
  });

  it("a blob that is not base64 is unreadable, not a crash", async () => {
    seed(JSON.stringify({ SMTP_URL: { blob: "<<<", setAt: "t" }, AI_GROQ_KEY: { setAt: "t" } }));
    const { store } = make();
    expect(await store.get("SMTP_URL")).toBeUndefined();
    expect(await store.get("AI_GROQ_KEY")).toBeUndefined();
  });

  it.each([["garbage", "{not json"], ["null", "null"], ["an array", "[]"], ["a string", '"x"']])("%s file is moved aside and treated as empty", async (_n, text) => {
    seed(text);
    const { store, problems } = make();
    expect(await store.list()).toEqual([]);
    const aside = readdirSync(join(dir, "config")).filter((f) => f.startsWith("secrets.enc.corrupt-"));
    expect(aside).toHaveLength(1);
    expect(readFileSync(join(dir, "config", aside[0]!), "utf8")).toBe(text);
    expect(problems).toHaveLength(1);
    await store.set("SMTP_URL", "again");
    expect(await store.get("SMTP_URL")).toBe("again");
  });

  it("inherited property names are not secrets", async () => {
    const { store } = make();
    expect(await store.get("constructor")).toBeUndefined();
    expect(await store.meta("toString")).toBeUndefined();
  });
});
