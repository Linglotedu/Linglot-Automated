import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCommand } from "../command.js";
import { FileSecretStore } from "../files.js";
import { parseSddlAllows } from "./checks.js";
import { dpapiCodec, protectSecretsFile } from "./secrets.js";

describe.skipIf(process.platform !== "win32")("real DPAPI (Windows only)", () => {
  it("round-trips a value inside a folder with Vietnamese characters", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dữ liệu thử nghiệm "));
    try {
      const file = join(dir, "config", "secrets.enc");
      const store = new FileSecretStore(file, dpapiCodec(runCommand), () => new Date().toISOString());
      await store.set("AI_GEMINI_KEY", "khóa-bí-mật-ặ 123");
      expect(await store.get("AI_GEMINI_KEY")).toBe("khóa-bí-mật-ặ 123");
      expect(readFileSync(file, "utf8")).not.toContain("khóa");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("restricts a real file to SYSTEM and Administrators", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dữ liệu thử nghiệm "));
    const file = join(dir, "secrets.enc");
    try {
      writeFileSync(file, "{}");
      await protectSecretsFile(runCommand, file);
      const acl = join(dir, "acl.txt");
      expect((await runCommand("icacls", [file, "/save", acl])).code).toBe(0);
      const allows = parseSddlAllows(readFileSync(acl).toString("utf16le"));
      // Only inheritance is removed by the call; an explicit entry some sandbox adds to new files is not ours to judge, so look at who may write.
      expect(allows.filter((a) => (a.mask & 0x2) !== 0).map((a) => a.sid).sort()).toEqual(["S-1-5-18", "S-1-5-32-544"]);
    } finally {
      // Locked out on purpose (the service runs as SYSTEM). As owner this user can give itself access back to clean up.
      await runCommand("icacls", [file, "/grant", `${process.env.USERNAME ?? ""}:F`]);
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
