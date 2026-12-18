import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCommand } from "../command.js";
import { createDirWithSddl, gateReason, parseSddl, readGateLine, readOwnerAccessSddl } from "./install-acl.js";
import { psInput, PS_ARGS } from "../powershell.js";

// Real PowerShell and Win32, only inside its own temp folder, as an ordinary (not elevated) user. Owner BA needs
// elevation, so the created folder's SDDL names no owner and grants the current user.
describe.skipIf(process.platform !== "win32")("installer ACL calls on real Windows", () => {
  it("reads a gate line, creates a folder with a protected DACL in one call, reports a second create as existing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dữ liệu thử nghiệm acl "));
    try {
      const who = await runCommand("powershell", PS_ARGS, { input: psInput(["[Console]::Out.Write([Security.Principal.WindowsIdentity]::GetCurrent().User.Value)"]), timeoutMs: 60_000 });
      const sid = who.stdout.trim();
      expect(sid).toMatch(/^S-1-5-21-[\d-]+$/);

      const line = await readGateLine(runCommand, dir);
      expect(line).toMatch(/^GATE attrs=0x[0-9a-f]{8} sddl=O:\S+D:/);
      expect(gateReason(line)).toMatch(/^owner /); // parsed: refused only because the temp folder belongs to this user

      const made = join(dir, "đã tạo");
      const sddl = `D:PAI(A;OICI;FA;;;${sid})(A;OICI;FA;;;SY)`;
      expect(await createDirWithSddl(runCommand, made, sddl)).toBe("created");
      const actual = parseSddl((await readOwnerAccessSddl(runCommand, made)) ?? "");
      expect(actual).toMatchObject({ protected: true, complete: true });
      // Exactly the two requested ACEs (Windows may list them in another order).
      expect([...actual.aces].sort((a, b) => a.sid.localeCompare(b.sid))).toEqual([{ type: "A", sid: "S-1-5-18", mask: 0x1f01ff }, { type: "A", sid, mask: 0x1f01ff }].sort((a, b) => a.sid.localeCompare(b.sid)));
      expect(await readGateLine(runCommand, made)).toMatch(/^GATE attrs=0x[0-9a-f]{6}1[0-9a-f] sddl=O:\S+D:P[A-Z]*\(/);
      expect(await createDirWithSddl(runCommand, made, sddl)).toBe("exists");

      const link = join(dir, "liên kết");
      symlinkSync(made, link, "junction");
      expect(gateReason(await readGateLine(runCommand, link))).toMatch(/reparse/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
