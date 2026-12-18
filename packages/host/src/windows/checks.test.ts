import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeRun } from "../fake.test-helper.js";
import { join } from "node:path";
import { aclCheck, aclFixVi, grantInstallReader, parseSddlAllows, powerCheck, rightsMask, secureInstallTree, timeServiceCheck, windowsChecks } from "./checks.js";

// Vietnamese labels on purpose: the parser must not depend on them.
const powercfg = (acHex: string): string => `GUID của Gói Nguồn: 381b4222-f694-41f0-9685-ff5bb260df2e  (Cân bằng)
  GUID Nhóm Phụ: 238c9fa8-0aad-41ed-83f4-97be242c8f20  (Ngủ)
    GUID Thiết Đặt Nguồn: 29f6c1db-86da-48c5-9fdb-f2b67b1f44da  (Ngủ sau)
      Chỉ Mục Thiết Đặt Tối Thiểu Có Thể: 0x00000000
      Chỉ Mục Thiết Đặt Tối Đa Có Thể: 0xffffffff
      Gia Số Thiết Đặt Có Thể: 0x00000001
      Đơn vị: Giây
    Chỉ Mục Thiết Đặt Nguồn AC Hiện Tại: ${acHex}
    Chỉ Mục Thiết Đặt Nguồn DC Hiện Tại: 0x00000708
`;

describe("powerCheck", () => {
  it("fails with a Vietnamese fix when AC sleep is 30 minutes", async () => {
    const run = fakeRun(() => ({ stdout: powercfg("0x00000708") }));
    const c = await powerCheck(run);
    expect(c).toMatchObject({ id: "power", ok: false });
    expect(c.messageVi).toContain("30 phút");
    expect(c.fixVi).toContain("powercfg /change standby-timeout-ac 0");
    expect(run.calls[0]!.args).toContain("238c9fa8-0aad-41ed-83f4-97be242c8f20");
    expect(run.calls[0]!.args).toContain("29f6c1db-86da-48c5-9fdb-f2b67b1f44da");
  });
  it("passes when AC is zero even if DC is not", async () => {
    expect((await powerCheck(fakeRun(() => ({ stdout: powercfg("0x00000000") })))).ok).toBe(true);
  });
  it("fails safe on unreadable output", async () => {
    expect((await powerCheck(fakeRun(() => ({ code: 1 })))).ok).toBe(false);
  });
});

describe("timeServiceCheck", () => {
  const qc = (type: string) => fakeRun(() => ({ stdout: `        TYPE               : 20  WIN32_SHARE_PROCESS\n        START_TYPE         : ${type}  X` }));
  it("passes for trigger-start (3) and auto (2), even though the service is normally stopped", async () => {
    expect((await timeServiceCheck(qc("3"))).ok).toBe(true);
    expect((await timeServiceCheck(qc("2"))).ok).toBe(true);
  });
  it("fails only when disabled (4)", async () => {
    const bad = await timeServiceCheck(qc("4"));
    expect(bad.ok).toBe(false);
    expect(bad.fixVi).toContain("w32time");
  });
  it("fails safe when the output cannot be read", async () => {
    expect((await timeServiceCheck(fakeRun(() => ({ code: 5 })))).ok).toBe(false);
  });
});

describe("aclCheck", () => {
  const dir = "C:\\Linglot Test\\dữ liệu";
  const sddl = (aces: string): string => `${dir}\nD:PAI${aces}\n`;
  const GOOD = "(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)";
  /** Fake icacls: the first path gets `data`, a path ending in secrets.enc gets `secrets`. */
  const run = (data: string, secrets?: string) =>
    fakeRun((_c, args) => {
      writeFileSync(args[2]!, String(args[0]).endsWith("secrets.enc") ? (secrets ?? "") : data);
      return {};
    });
  const read = (p: string): Promise<string> => readFile(p, "utf8");
  const check = (data: string, secrets?: string) => aclCheck(run(sddl(data), secrets === undefined ? undefined : sddl(secrets)), dir, read, () => secrets !== undefined);

  it("maps aliases to SIDs and rights to masks", () => {
    expect(parseSddlAllows("D:PAI(A;OICI;FA;;;SY)(A;OICI;0x1301bf;;;BA)(D;;FA;;;WD)(A;;CCDC;;;XX)")).toEqual([
      { sid: "S-1-5-18", mask: 0x1f01ff },
      { sid: "S-1-5-32-544", mask: 0x1301bf },
      { sid: "XX", mask: 0x3 },
    ]);
    expect(rightsMask("FR")).toBe(0x120089);
    expect(rightsMask("ZZ")).toBe(0xffffffff);
  });
  it("accepts SYSTEM, Administrators and TrustedInstaller", async () => {
    expect((await check(GOOD + "(A;OICI;FA;;;S-1-5-80-956008885-3425610827-3409883018-1302640431-2228000330)")).ok).toBe(true);
  });
  it("rejects a write by Users and names the fix", async () => {
    const c = await check(GOOD + "(A;OICI;0x1301bf;;;BU)");
    expect(c.ok).toBe(false);
    expect(c.fixVi).toContain("'*S-1-5-18:(OI)(CI)F'");
  });
  it.each([
    ["write-DAC by Everyone", "(A;OICI;WD;;;WD)"],
    ["delete-child by Users", "(A;OICI;DT;;;BU)"],
    ["generic write by Authenticated Users", "(A;OICI;GW;;;AU)"],
    ["modify rights spelled out", "(A;OICI;FW;;;BU)"],
    ["an ordinary user SID", "(A;OICI;FA;;;S-1-5-21-1-2-3-1001)"],
    ["an alias we do not know", "(A;OICI;FA;;;ZQ)"],
    ["a write-owner right", "(A;OICI;WO;;;IU)"],
  ])("rejects %s", async (_n, ace) => {
    expect((await check(GOOD + ace)).ok).toBe(false);
  });
  it("lets strangers read the folder", async () => {
    expect((await check(GOOD + "(A;OICI;FR;;;BU)(A;OICI;FR;;;S-1-5-21-1-2-3-1001)")).ok).toBe(true);
  });
  it("ignores deny entries", async () => {
    expect((await check(GOOD + "(D;OICI;FA;;;BU)")).ok).toBe(true);
  });
  it("rejects a missing SYSTEM entry", async () => {
    expect((await check("(A;OICI;FA;;;BA)")).ok).toBe(false);
  });
  it("fails when secrets.enc can be read by anyone else", async () => {
    expect((await check(GOOD, GOOD)).ok).toBe(true);
    for (const ace of ["(A;;FR;;;BU)", "(A;;FA;;;S-1-5-21-1-2-3-1001)", "(A;;GR;;;AU)", "(A;;0x120089;;;WD)"]) {
      const c = await check(GOOD, GOOD + ace);
      expect(c.ok, ace).toBe(false);
      expect(c.messageVi).toContain("secrets.enc");
    }
  });
  it("gives the exact PowerShell-safe fix, with the installing user read grants", async () => {
    const c = await check("(A;OICI;FA;;;SY)");
    expect(c.fixVi).toBe(
      "Chạy trong PowerShell (Run as administrator): icacls 'C:\\Linglot Test\\dữ liệu' /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F'\n" +
        "Rồi cấp lại quyền đọc cho tài khoản cài đặt: icacls 'C:\\Linglot Test\\dữ liệu\\config\\admin-token' /grant:r \"${env:USERNAME}:R\" ; icacls 'C:\\Linglot Test\\dữ liệu\\logs' /grant:r \"${env:USERNAME}:(OI)(CI)R\"",
    );
  });
  it("escapes a quote in the path", () => {
    expect(aclFixVi("C:\\o'neil")).toContain("icacls 'C:\\o''neil' /inheritance");
  });
});

describe("windowsChecks", () => {
  it("one check failing to start does not hide the others", async () => {
    const run = fakeRun((cmd) => {
      if (cmd === "powercfg") throw new Error("spawn powercfg ENOENT");
      return cmd === "sc.exe" ? { stdout: "START_TYPE : 3 DEMAND_START" } : {};
    });
    const out = await windowsChecks(run, "C:\\x", () => Promise.resolve({ bavail: 10 ** 9, bsize: 4096 }), () => Promise.resolve("D:(A;;FA;;;SY)(A;;FA;;;BA)"));
    expect(out.map((c) => [c.id, c.ok])).toEqual([["power", false], ["disk", true], ["acl", true], ["time", true]]);
  });
});

describe("windowsChecks (full)", () => {
  it("returns the four checks, disk failing under 2 GB", async () => {
    const run = fakeRun((cmd) => (cmd === "powercfg" ? { stdout: powercfg("0x00000000") } : cmd === "sc.exe" ? { stdout: "START_TYPE : 3 DEMAND_START" } : {}));
    const out = await windowsChecks(run, "C:\\x", () => Promise.resolve({ bavail: 1000, bsize: 4096 }), () => Promise.resolve("D:(A;;FA;;;SY)(A;;FA;;;BA)"));
    expect(out.map((c) => [c.id, c.ok])).toEqual([["power", true], ["disk", false], ["acl", true], ["time", true]]);
    expect(out[1]!.fixVi).toBeTruthy();
  });
});

describe("secureInstallTree", () => {
  let base: string;
  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), "linglot-acl-cài-"));
  });
  afterEach(() => rmSync(base, { recursive: true, force: true }));
  const sys = "*S-1-5-18:(OI)(CI)F";
  const adm = "*S-1-5-32-544:(OI)(CI)F";

  it("takes ownership, locks data\\ before resetting anything, then the root, then resets the root's other children", async () => {
    const root = join(base, "Linglot");
    const data = join(root, "data");
    mkdirSync(join(data, "config"), { recursive: true });
    mkdirSync(join(root, "bin"));
    writeFileSync(join(root, "current.txt"), "v");
    const run = fakeRun(() => ({}));
    await secureInstallTree(run, root, data);
    expect(run.calls.map((c) => [c.cmd, ...c.args])).toEqual([
      ["icacls", root, "/setowner", "*S-1-5-32-544", "/T", "/C"],
      ["icacls", data, "/inheritance:r", "/grant:r", sys, adm],
      ["icacls", join(data, "config"), "/reset", "/T", "/C"],
      ["icacls", root, "/inheritance:r", "/grant:r", sys, adm, "*S-1-5-32-545:(OI)(CI)RX"],
      ["icacls", join(root, "bin"), "/reset", "/T", "/C"],
      ["icacls", join(root, "current.txt"), "/reset", "/T", "/C"],
    ]);
  });

  it("creates data\\ only after the root is locked, and locks it at once", async () => {
    const root = join(base, "Linglot");
    mkdirSync(root);
    const run = fakeRun(() => ({}));
    await secureInstallTree(run, root, join(root, "data"));
    expect(run.calls.map((c) => c.args[0])).toEqual([root, root, join(root, "data")]);
    expect(existsSync(join(root, "data"))).toBe(true);
  });

  it("throws when icacls fails", async () => {
    await expect(secureInstallTree(fakeRun(() => ({ code: 5 })), base, join(base, "data"))).rejects.toThrow(/icacls/);
  });
});

describe("grantInstallReader", () => {
  it("lets the user read the admin token and the logs, by SID", async () => {
    const run = fakeRun(() => ({}));
    await grantInstallReader(run, "D", "S-1-5-21-1-2-3-1001");
    expect(run.calls.map((c) => [c.cmd, ...c.args])).toEqual([
      ["icacls", join("D", "config", "admin-token"), "/grant:r", "*S-1-5-21-1-2-3-1001:R"],
      ["icacls", join("D", "logs"), "/grant:r", "*S-1-5-21-1-2-3-1001:(OI)(CI)R"],
    ]);
    await expect(grantInstallReader(run, "D", "S-1-5-21 /grant Everyone:F")).rejects.toThrow(/SID/);
  });
});
