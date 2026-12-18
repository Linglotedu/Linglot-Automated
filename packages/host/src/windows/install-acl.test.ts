import { describe, expect, it } from "vitest";
import { fakeRun } from "../fake.test-helper.js";
import { DATA_SDDL, grantInstallReader, parseSddl, readOwnerAccessSddl, resetInstallChild, ROOT_SDDL, setDirSddl, untrustedReason } from "./install-acl.js";
import { join } from "node:path";

const b64 = (s: string): string => Buffer.from(s, "utf8").toString("base64");

describe("SDDL rules", () => {
  it("parses owner, protection and ACEs, mapping aliases to SIDs", () => {
    expect(parseSddl("O:BAD:PAI(A;OICI;FA;;;SY)(A;OICI;0x1200a9;;;BU)")).toEqual({
      owner: "S-1-5-32-544", protected: true,
      aces: [{ type: "A", sid: "S-1-5-18", mask: 0x1f01ff }, { type: "A", sid: "S-1-5-32-545", mask: 0x1200a9 }],
    });
    expect(parseSddl("O:S-1-5-21-1-2-3-1001D:AI(A;OICIID;FA;;;AU)")).toMatchObject({ owner: "S-1-5-21-1-2-3-1001", protected: false });
  });

  it("trusts exactly what the installer sets (as Get-Acl prints it without the group)", () => {
    expect(untrustedReason(ROOT_SDDL.replace("G:SY", ""), "root")).toBeUndefined();
    expect(untrustedReason(DATA_SDDL, "data")).toBeUndefined();
    expect(untrustedReason("O:SYD:PAI(A;OICI;GA;;;BA)(A;OICI;GRGX;;;BU)", "root")).toBeUndefined();
  });

  it.each([
    ["an ordinary owner", "O:S-1-5-21-1-2-3-1001D:PAI(A;OICI;FA;;;SY)", "root"],
    ["an unprotected DACL", "O:BAD:AI(A;OICI;FA;;;SY)", "root"],
    ["a foreign explicit ACE", "O:BAD:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;S-1-5-21-1-2-3-1001)", "root"],
    ["Users with write", "O:BAD:PAI(A;OICI;FA;;;SY)(A;OICI;0x1301bf;;;BU)", "root"],
    ["Users on data", "O:BAD:PAI(A;OICI;FA;;;SY)(A;OICI;0x1200a9;;;BU)", "data"],
    ["a deny ACE", "O:BAD:PAI(D;OICI;FA;;;SY)(A;OICI;FA;;;BA)", "data"],
    ["nothing readable", undefined, "root"],
  ] as const)("refuses %s", (_n, sddl, kind) => {
    expect(untrustedReason(sddl, kind)).toBeDefined();
  });

  it("checks only the owner for a marker file", () => {
    expect(untrustedReason("O:BAD:AI(A;;FA;;;AU)", "owner-only")).toBeUndefined();
    expect(untrustedReason("O:S-1-5-21-9-9-9-1001D:PAI(A;;FA;;;SY)", "owner-only")).toBeDefined();
  });
});

describe("Windows calls", () => {
  it("sets owner, group and DACL in one SetAccessControl, path as base64 on stdin", async () => {
    const run = fakeRun(() => ({}));
    await setDirSddl(run, "C:\\Linglot ổ", ROOT_SDDL);
    const script = run.calls[0]!.o?.input ?? "";
    expect(run.calls[0]!.cmd).toBe("powershell");
    expect(script).toContain(`FromBase64String('${b64("C:\\Linglot ổ")}')`);
    expect(script).toContain(`SetSecurityDescriptorSddlForm('${ROOT_SDDL}')`);
    expect(script).toContain(".SetAccessControl($ds)");
    await expect(setDirSddl(fakeRun(() => ({ code: 1 })), "C:\\x", DATA_SDDL)).rejects.toThrow();
    await expect(setDirSddl(run, "C:\\x", "O:BA'); Remove-Item")).rejects.toThrow(/SDDL/);
  });

  it("reads owner and access as SDDL", async () => {
    const run = fakeRun(() => ({ stdout: "O:BAD:PAI(A;OICI;FA;;;SY)\r\n" }));
    expect(await readOwnerAccessSddl(run, "C:\\x")).toBe("O:BAD:PAI(A;OICI;FA;;;SY)");
    expect(run.calls[0]!.o?.input).toContain("GetSecurityDescriptorSddlForm('Owner, Access')");
    expect(await readOwnerAccessSddl(fakeRun(() => ({ code: 1 })), "C:\\x")).toBeUndefined();
  });

  it("resets a child's owner and ACEs on the link itself (/L), throwing when icacls fails", async () => {
    const run = fakeRun(() => ({}));
    await resetInstallChild(run, "C:\\Linglot\\bin");
    expect(run.calls.map((c) => [c.cmd, ...c.args])).toEqual([
      ["icacls", "C:\\Linglot\\bin", "/setowner", "*S-1-5-32-544", "/T", "/C", "/L"],
      ["icacls", "C:\\Linglot\\bin", "/reset", "/T", "/C", "/L"],
    ]);
    await expect(resetInstallChild(fakeRun(() => ({ code: 5 })), "C:\\x")).rejects.toThrow(/icacls/);
  });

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
