import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MachineConfig } from "@linglot/core";
import { createHost, KNOWN_SECRET_NAMES, NotSupportedError } from "./index.js";
import { fakeRun } from "./fake.test-helper.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "Linglot Test dữ liệu "));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const cfg = (host: MachineConfig["host"]): MachineConfig => ({ host, dataDir: join(dir, "data"), adminPort: 47800, testMode: false, testAllowList: [], releaseRepo: "o/r", admins: [] });
const plenty = () => Promise.resolve({ bavail: 10 ** 9, bsize: 4096 });

describe("createHost", () => {
  it("lists the known secret names", () => {
    expect(KNOWN_SECRET_NAMES).toContain("GITHUB_READ_TOKEN");
    expect(KNOWN_SECRET_NAMES).toContain("BACKUP_PASSPHRASE");
    expect(KNOWN_SECRET_NAMES).toHaveLength(12);
  });

  it("windows: paths and DPAPI-backed secrets via the injected launcher", async () => {
    const run = fakeRun((_c, _a, o) => ({ stdout: o?.input?.includes("::Protect(") ? "QUJD" : "" }));
    const h = createHost(cfg("windows-service"), "C:\\Linglot Test", { run, statfs: plenty });
    expect(h.kind).toBe("windows-service");
    expect(h.paths).toMatchObject({ root: "C:\\Linglot Test", data: join(dir, "data"), bin: join("C:\\Linglot Test", "bin"), versions: join("C:\\Linglot Test", "versions"), currentFile: join("C:\\Linglot Test", "current.txt") });
    await h.secrets.set("SMTP_URL", "x");
    expect(await h.secrets.list()).toEqual(["SMTP_URL"]);
  });

  it("dev: warns once, plain secrets, service unsupported, no checks", async () => {
    const warnings: string[] = [];
    const h = createHost(cfg("dev"), dir, { warn: (m) => warnings.push(m) });
    expect(warnings).toHaveLength(1);
    await h.secrets.set("AI_GROQ_KEY", "k");
    expect(await h.secrets.get("AI_GROQ_KEY")).toBe("k");
    expect(statSync(join(dir, "data", "config", "secrets.dev.json")).isFile()).toBe(true);
    await expect(h.service.start()).rejects.toBeInstanceOf(NotSupportedError);
    await expect(h.service.status()).rejects.toBeInstanceOf(NotSupportedError);
    expect(await h.checks()).toEqual([]);
  });

  it("linux: file mode 0600 where the OS has modes, disk check only, service throws", async () => {
    const h = createHost(cfg("linux-docker"), dir, { statfs: plenty, env: {}, warn: () => {} });
    await h.secrets.set("AI_GROQ_KEY", "k");
    if (process.platform !== "win32") expect(statSync(join(dir, "data", "config", "secrets.json")).mode & 0o777).toBe(0o600);
    expect((await h.checks()).map((c) => c.id)).toEqual(["disk"]);
    await expect(h.service.install({ name: "LinglotAssistant", display: "Linglot Assistant", exe: "x", args: [] })).rejects.toBeInstanceOf(NotSupportedError);
    expect(await h.service.status()).toBe("running");
  });
});
