import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCommand } from "../command.js";
import { FileSecretStore } from "../files.js";
import { dpapiCodec } from "./secrets.js";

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
});
