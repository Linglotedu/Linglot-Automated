import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fakeRun } from "../fake.js";
import { aclCheck, parseSddlAllows, powerCheck, timeServiceCheck, windowsChecks } from "./checks.js";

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
  it("reads the numeric state", async () => {
    expect((await timeServiceCheck(fakeRun(() => ({ stdout: "        STATE              : 4  RUNNING" })))).ok).toBe(true);
    const bad = await timeServiceCheck(fakeRun(() => ({ stdout: "        STATE              : 1  STOPPED" })));
    expect(bad.ok).toBe(false);
    expect(bad.fixVi).toContain("w32time");
  });
});

describe("aclCheck", () => {
  const sddl = (aces: string): string => `C:\\Linglot Test\\dữ liệu\nD:PAI${aces}\n`;
  const run = (text: string) =>
    fakeRun((_c, args) => {
      writeFileSync(args[2]!, text);
      return {};
    });
  const read = async (p: string): Promise<string> => (await import("node:fs/promises")).readFile(p, "utf8");

  it("parses aliases to SIDs", () => {
    expect(parseSddlAllows("D:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(D;;FA;;;WD)")).toEqual([
      { sid: "S-1-5-18", rights: "FA" },
      { sid: "S-1-5-32-544", rights: "FA" },
    ]);
  });
  it("accepts SYSTEM and Administrators only", async () => {
    const c = await aclCheck(run(sddl("(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;S-1-5-21-1-2-3-1001)")), "C:\\Linglot Test\\dữ liệu", read);
    expect(c.ok).toBe(true);
  });
  it("rejects Users write and names the fix with SIDs", async () => {
    const c = await aclCheck(run(sddl("(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1301bf;;;BU)")), "C:\\Linglot Test\\dữ liệu", read);
    expect(c.ok).toBe(false);
    expect(c.fixVi).toContain("*S-1-5-18");
    expect(c.fixVi).toContain("*S-1-5-32-544");
  });
  it("lets Users read", async () => {
    expect((await aclCheck(run(sddl("(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FR;;;BU)")), "C:\\x", read)).ok).toBe(true);
  });
  it("rejects a missing SYSTEM entry", async () => {
    expect((await aclCheck(run(sddl("(A;OICI;FA;;;BA)")), "C:\\x", read)).ok).toBe(false);
  });
});

describe("windowsChecks", () => {
  it("returns the four checks, disk failing under 2 GB", async () => {
    const run = fakeRun((cmd) => (cmd === "powercfg" ? { stdout: powercfg("0x00000000") } : cmd === "sc.exe" ? { stdout: "STATE : 4 RUNNING" } : {}));
    const out = await windowsChecks(run, "C:\\x", () => Promise.resolve({ bavail: 1000, bsize: 4096 }), () => Promise.resolve("D:(A;;FA;;;SY)(A;;FA;;;BA)"));
    expect(out.map((c) => [c.id, c.ok])).toEqual([["power", true], ["disk", false], ["acl", true], ["time", true]]);
    expect(out[1]!.fixVi).toBeTruthy();
  });
});
