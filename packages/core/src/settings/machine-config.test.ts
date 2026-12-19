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
      host: "dev", dataDir: dir, adminPort: 47800, testMode: false, testAllowList: [], admins: [], releaseRepo: "linglotedu/Linglot-Automated",
    });
  });
  it("takes a server's values from the environment over the file", () => {
    write("host: dev\nadminPort: 47801\n");
    const m = loadMachineConfig(dir, { LINGLOT_HOST: "linux-docker", LINGLOT_ADMIN_HOST: "0.0.0.0", LINGLOT_ADMIN_PORT: "8080", LINGLOT_ADMIN_HOSTS: "bot.example.org, x.example.org", LINGLOT_TRUSTED_PROXIES: "172.18.0.2" });
    expect(m).toMatchObject({ host: "linux-docker", adminHost: "0.0.0.0", adminPort: 8080, adminHosts: ["bot.example.org", "x.example.org"], trustedProxies: ["172.18.0.2"] });
    expect(loadMachineConfig(dir, {}).adminPort).toBe(47801);
    expect(() => loadMachineConfig(dir, { LINGLOT_ADMIN_PORT: "nope" })).toThrow(/adminPort/);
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
