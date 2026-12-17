import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadMachineConfig } from "./machine-config.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "linglot-mc-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const write = (text: string) => {
  mkdirSync(join(dir, "config"), { recursive: true });
  writeFileSync(join(dir, "config", "machine.yaml"), text);
};

describe("loadMachineConfig", () => {
  it("fills defaults when the file is missing", () => {
    expect(loadMachineConfig(dir)).toEqual({
      host: "dev", dataDir: dir, adminPort: 47800, testMode: false, testAllowList: [], admins: [], releaseRepo: "thaitri2005/Linglot-Automated",
    });
  });
  it("fills defaults for a partial file and keeps given values", () => {
    write("host: windows-service\ncontrolGroupId: g1\nadmins: [u1]\nbackupCopyDir: E:/b\n");
    expect(loadMachineConfig(dir)).toMatchObject({ host: "windows-service", adminPort: 47800, controlGroupId: "g1", admins: ["u1"], backupCopyDir: "E:/b", dataDir: dir });
  });
  it("rejects an unknown host and a bad port", () => {
    write("host: mac\n");
    expect(() => loadMachineConfig(dir)).toThrow(/host/);
    write("adminPort: 99999\n");
    expect(() => loadMachineConfig(dir)).toThrow(/adminPort/);
  });
});
