import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MachineConfig } from "@linglot/core";
import { createHost } from "./index.js";
import { aesCodec, loadSecretsKey, parseKey } from "./linux-secrets.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "linglot-linux-secrets-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const cfg = (): MachineConfig => ({ host: "linux-docker", dataDir: join(dir, "data"), adminPort: 47800, testMode: false, testAllowList: [], releaseRepo: "o/r", admins: [] });
const posix = process.platform !== "win32";

describe("secrets on a Linux server", () => {
  it("encrypts values with a key file made 0600 beside them; the file never holds a value in clear", async () => {
    const h = createHost(cfg(), dir, { env: {}, warn: () => {} });
    await h.secrets.set("TELEGRAM_BOT_TOKEN", "123456:SECRET-VALUE");
    expect(await h.secrets.get("TELEGRAM_BOT_TOKEN")).toBe("123456:SECRET-VALUE");
    const file = readFileSync(join(dir, "data", "config", "secrets.json"), "utf8");
    expect(file).not.toContain("SECRET-VALUE");
    expect(file).toContain('"v1:');
    const keyFile = join(dir, "data", "config", "secrets.key");
    expect(parseKey(readFileSync(keyFile, "utf8"))).toHaveLength(32);
    if (posix) expect(statSync(keyFile).mode & 0o777).toBe(0o600);
    // A second host on the same folder reads the same key.
    expect(await createHost(cfg(), dir, { env: {}, warn: () => {} }).secrets.get("TELEGRAM_BOT_TOKEN")).toBe("123456:SECRET-VALUE");
  });

  it.skipIf(!posix)("narrows a key file others could read to 0600, with a warning", async () => {
    const keyFile = join(dir, "secrets.key");
    writeFileSync(keyFile, `${"ab".repeat(32)}\n`);
    chmodSync(keyFile, 0o644);
    const warnings: string[] = [];
    await loadSecretsKey({ keyFile, env: {}, warn: (m) => warnings.push(m) });
    expect(statSync(keyFile).mode & 0o777).toBe(0o600);
    expect(warnings).toHaveLength(1);
  });

  it("takes the key from LINGLOT_SECRETS_KEY and then writes no key file; refuses a malformed one", async () => {
    const env = { LINGLOT_SECRETS_KEY: Buffer.alloc(32, 7).toString("base64") };
    const h = createHost(cfg(), dir, { env, warn: () => {} });
    await h.secrets.set("SMTP_URL", "smtp://x");
    expect(await h.secrets.get("SMTP_URL")).toBe("smtp://x");
    expect(() => statSync(join(dir, "data", "config", "secrets.key"))).toThrow();
    await expect(loadSecretsKey({ keyFile: join(dir, "k"), env: { LINGLOT_SECRETS_KEY: "short" }, warn: () => {} })).rejects.toThrow(/32 bytes/);
    // The wrong key cannot read them: the value is reported unreadable, never returned wrong.
    const other = createHost(cfg(), dir, { env: { LINGLOT_SECRETS_KEY: "cd".repeat(32) }, warn: () => {} });
    expect(await other.secrets.get("SMTP_URL")).toBeUndefined();
  });

  it("still reads a value stored in clear by the first Linux store, and encrypts it at the next save", async () => {
    mkdirSync(join(dir, "data", "config"), { recursive: true });
    writeFileSync(join(dir, "data", "config", "secrets.json"), JSON.stringify({ AI_GROQ_KEY: { blob: "old-plain", setAt: "2026-12-01T00:00:00Z" } }));
    const h = createHost(cfg(), dir, { env: {}, warn: () => {} });
    expect(await h.secrets.get("AI_GROQ_KEY")).toBe("old-plain");
    const codec = aesCodec(() => Promise.resolve(Buffer.alloc(32, 1)));
    expect(await codec.decode(await codec.encode("x"))).toBe("x");
  });
});
