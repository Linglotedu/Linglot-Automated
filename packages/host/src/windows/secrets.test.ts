import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeDpapi, fakeRun } from "../fake.js";
import { FileSecretStore } from "../files.js";
import { dpapiCodec } from "./secrets.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "Linglot Test dữ liệu "));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const make = (run = fakeDpapi()) => ({ run, store: new FileSecretStore(join(dir, "config", "secrets.enc"), dpapiCodec(run), () => "2026-12-18T00:00:00.000Z") });

describe("DPAPI secret store", () => {
  it("passes the value on stdin, never in arguments", async () => {
    const { run, store } = make();
    await store.set("AI_GEMINI_KEY", "sekrit-value-ă");
    const call = run.calls[0]!;
    expect(call.cmd).toBe("powershell");
    expect(call.args).toEqual(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "-"]);
    expect(JSON.stringify(call.args)).not.toContain("sekrit");
    expect(call.o?.input).toContain("DataProtectionScope]::LocalMachine");
    expect(call.o?.input).toContain("Add-Type -AssemblyName System.Security");
    expect(call.o?.input).not.toContain("sekrit-value");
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
  });
});
