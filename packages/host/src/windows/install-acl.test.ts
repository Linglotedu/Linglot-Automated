import { describe, expect, it } from "vitest";
import { fakeRun } from "../fake.test-helper.js";
import { createDirWithSddl, createFileWithSddl, DATA_SDDL, gateReason, grantInstallReader, rootGate, MARKER_SDDL, parseSddl, readOwnerAccessSddl, resetInstallChild, ROOT_SDDL, setDirSddl, untrustedReason } from "./install-acl.js";
import { join } from "node:path";

const b64 = (s: string): string => Buffer.from(s, "utf8").toString("base64");
/** The script with the base64 C# source of its one-line Add-Type decoded and appended, for assertions. */
const withNative = (script: string): string => {
  const m = /Add-Type -TypeDefinition \(\[Text\.Encoding\]::UTF8\.GetString\(\[Convert\]::FromBase64String\('([^']*)'\)\)\)/.exec(script);
  return `${script}\n${m ? Buffer.from(m[1] as string, "base64").toString("utf8") : ""}`;
};

describe("SDDL rules", () => {
  it("parses owner, protection and ACEs, mapping aliases to SIDs", () => {
    expect(parseSddl("O:BAD:PAI(A;OICI;FA;;;SY)(A;OICI;0x1200a9;;;BU)")).toEqual({
      owner: "S-1-5-32-544", protected: true,
      aces: [{ type: "A", sid: "S-1-5-18", mask: 0x1f01ff }, { type: "A", sid: "S-1-5-32-545", mask: 0x1200a9 }], complete: true,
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
    ["a conditional (callback) ACE", "O:BAD:PAI(A;OICI;FA;;;SY)(XA;OICI;FA;;;WD;(Member_of {SID(BA)}))", "root"],
    ["an ACE with a seventh field", "O:BAD:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA;x)", "data"],
    ["an object ACE", "O:BAD:PAI(A;OICI;FA;;;SY)(OA;;FA;bf967a86-0de6-11d0-a285-00aa003049e2;;BA)", "data"],
    ["trailing text", "O:BAD:PAI(A;OICI;FA;;;SY)S:AI(AU;SA;FA;;;WD)", "data"],
    ["no DACL", "O:BA", "data"],
  ] as const)("refuses %s", (_n, sddl, kind) => {
    expect(untrustedReason(sddl, kind)).toBeDefined();
  });

  it("checks only the owner for a marker file", () => {
    expect(untrustedReason("O:BAD:AI(A;;FA;;;AU)", "owner-only")).toBeUndefined();
    expect(untrustedReason("O:S-1-5-21-9-9-9-1001D:PAI(A;;FA;;;SY)", "owner-only")).toBeDefined();
  });
});

describe("root gate", () => {
  const good = "O:BAD:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1200a9;;;BU)";
  it("opens one handle without following a reparse point and without sharing DELETE, and reads everything from it", async () => {
    const run = fakeRun(() => ({ stdout: `GATE attrs=0x00000010 sddl=${good}` }));
    expect(await rootGate(run, "C:\\Linglot")).toBeUndefined();
    const script = withNative(run.calls[0]!.o?.input ?? "");
    expect(script).toContain("CreateFileW(path, 0x80 | 0x20000, 1 | 2, IntPtr.Zero, 3, 0x02000000 | 0x00200000, IntPtr.Zero)");
    expect(script).toContain("GetFileInformationByHandle(h, out info)");
    expect(script).toContain("GetSecurityInfo(h, 1, 1 | 4,");
    expect(script).toContain("[Console]::Out.Write([LinglotNative]::Gate($p))");
  });

  it.each([
    ["a reparse point", `GATE attrs=0x00000410 sddl=${good}`, /reparse/],
    ["a file", `GATE attrs=0x00000020 sddl=${good}`, /not a folder/],
    ["an ordinary owner", "GATE attrs=0x00000010 sddl=O:S-1-5-21-1-2-3-1001D:PAI(A;OICI;FA;;;SY)", /owner/],
    ["an unprotected DACL", "GATE attrs=0x00000010 sddl=O:BAD:AI(A;OICIID;FA;;;AU)", /protected/],
    ["a foreign ACE", "GATE attrs=0x00000010 sddl=O:BAD:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;AU)", /ACE/],
    ["an error line", "GATE error=5", /unreadable \(error=5\)/],
    ["anything else", "garbage", /unreadable/],
  ] as const)("refuses %s", (_n, line, why) => {
    expect(gateReason(line)).toMatch(why);
  });

  it("ends every script with a blank line and loads the C# in one line (no here-string waiting on stdin)", async () => {
    const run = fakeRun(() => ({ stdout: "x" }));
    await rootGate(run, "C:\\x");
    await createDirWithSddl(run, "C:\\x", ROOT_SDDL).catch(() => undefined);
    for (const c of run.calls) {
      const input = c.o?.input ?? "";
      expect(input.endsWith("\n\n")).toBe(true);
      expect(input).not.toContain("@'");
      expect(input.split("\n").filter((l) => l.startsWith("Add-Type"))).toHaveLength(1);
    }
  });

  it("fails closed when PowerShell fails", async () => {
    expect(await rootGate(fakeRun(() => ({ code: 1, stdout: `GATE attrs=0x00000010 sddl=${good}` })), "C:\\x")).toMatch(/unreadable/);
  });
});

describe("Windows calls", () => {
  it("creates a folder with its descriptor in the same call, and reports one that already exists", async () => {
    const run = fakeRun(() => ({ stdout: "CREATED" }));
    expect(await createDirWithSddl(run, "C:\\Linglot", ROOT_SDDL)).toBe("created");
    const script = withNative(run.calls[0]!.o?.input ?? "");
    expect(script).toContain("CreateDirectoryW(string path, ref SA sa)");
    expect(script).toContain("ConvertStringSecurityDescriptorToSecurityDescriptorW");
    expect(script).toContain(`$e = [LinglotNative]::Create($p, '${ROOT_SDDL}')`);
    expect(script).toContain("if ($e -eq 183) { exit 4 }"); // ERROR_ALREADY_EXISTS
    expect(script).not.toContain("Test-Path");
    expect(await createDirWithSddl(fakeRun(() => ({ code: 4 })), "C:\\Linglot", ROOT_SDDL)).toBe("exists");
    await expect(createDirWithSddl(fakeRun(() => ({ code: 1 })), "C:\\Linglot", ROOT_SDDL)).rejects.toThrow();
    // Exit 0 with no answer means the script never ran: never "created".
    await expect(createDirWithSddl(fakeRun(() => ({})), "C:\\Linglot", ROOT_SDDL)).rejects.toThrow();
  });

  it("creates the marker as a new file with owner Administrators set explicitly", async () => {
    const run = fakeRun(() => ({ stdout: "WROTE" }));
    await createFileWithSddl(run, "C:\\Linglot\\.linglot-root", MARKER_SDDL, "2026-12-18\n");
    const script = run.calls[0]!.o?.input ?? "";
    expect(MARKER_SDDL.startsWith("O:BA")).toBe(true);
    expect(script).toContain(`SetSecurityDescriptorSddlForm('${MARKER_SDDL}')`);
    expect(script).toContain("[IO.FileMode]::CreateNew");
    expect(script).toContain(`FromBase64String('${b64("2026-12-18\n")}')`);
    await expect(createFileWithSddl(fakeRun(() => ({ code: 1 })), "C:\\x", MARKER_SDDL, "")).rejects.toThrow();
    await expect(createFileWithSddl(fakeRun(() => ({})), "C:\\x", MARKER_SDDL, "")).rejects.toThrow();
  });

  it("sets owner, group and DACL in one SetAccessControl, path as base64 on stdin", async () => {
    const run = fakeRun(() => ({ stdout: "SET" }));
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
