import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MachineConfig } from "@linglot/core";
import { createHost, KNOWN_SECRET_NAMES } from "./index.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "Linglot Test dữ liệu "));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const cfg = (host: MachineConfig["host"]): MachineConfig => ({ host, dataDir: join(dir, "data"), adminPort: 47800, testMode: false, testAllowList: [], admins: [] });
const plenty = () => Promise.resolve({ bavail: 10 ** 9, bsize: 4096 });

describe("createHost", () => {
  it("lists the known secret names", () => {
    expect(KNOWN_SECRET_NAMES).toContain("GITHUB_READ_TOKEN");
    expect(KNOWN_SECRET_NAMES).toContain("BACKUP_PASSPHRASE");
    expect(KNOWN_SECRET_NAMES).toHaveLength(10);
  });

  it("dev: warns once, plain secrets, no checks", async () => {
    const warnings: string[] = [];
    const h = createHost(cfg("dev"), { warn: (m) => warnings.push(m) });
    expect(warnings).toHaveLength(1);
    await h.secrets.set("AI_CLAUDE_KEY", "k");
    expect(await h.secrets.get("AI_CLAUDE_KEY")).toBe("k");
    expect(statSync(join(dir, "data", "config", "secrets.dev.json")).isFile()).toBe(true);
    expect(await h.checks()).toEqual([]);
  });

  it("linux: file mode 0600 where the OS has modes, disk check only", async () => {
    const h = createHost(cfg("linux-docker"), { statfs: plenty, env: {}, warn: () => {} });
    await h.secrets.set("AI_CLAUDE_KEY", "k");
    if (process.platform !== "win32") expect(statSync(join(dir, "data", "config", "secrets.json")).mode & 0o777).toBe(0o600);
    expect((await h.checks()).map((c) => c.id)).toEqual(["disk"]);
  });
});
