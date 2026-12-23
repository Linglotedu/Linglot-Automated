import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { atomicWrite, FileSecretStore } from "./files.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "Linglot Test dữ liệu "));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("atomicWrite", () => {
  it("protects the temp file while it is still empty, then writes", async () => {
    const file = join(dir, "s.enc");
    const events: string[] = [];
    await atomicWrite(file, "SECRET", undefined, (p) => {
      events.push(`protect size=${statSync(p).size}`);
      return Promise.resolve();
    });
    expect(events).toEqual(["protect size=0"]);
    expect(readFileSync(file, "utf8")).toBe("SECRET");
    expect(readdirSync(dir)).toEqual(["s.enc"]);
  });

  it("never writes the content when protect fails, and removes the temp file", async () => {
    const file = join(dir, "s.enc");
    let seen = "";
    await expect(
      atomicWrite(file, "SECRET", undefined, (p) => {
        seen = readFileSync(p, "utf8");
        return Promise.reject(new Error("icacls failed"));
      }),
    ).rejects.toThrow("icacls failed");
    expect(seen).toBe("");
    expect(existsSync(file)).toBe(false);
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe("FileSecretStore", () => {
  it("opens a key once, and again after it is changed; a failed reading is not kept", async () => {
    let [reads, broken] = [0, true];
    const codec = {
      encode: (v: string) => Promise.resolve(`x${v}`),
      decode: (b: string) => (reads++, broken ? Promise.reject(new Error("no memory")) : Promise.resolve(b.slice(1))),
    };
    const store = new FileSecretStore(join(dir, "s.json"), codec, () => "2026-12-23");
    await store.set("K", "one");
    expect(await store.get("K")).toBeUndefined();
    broken = false;
    expect([await store.get("K"), await store.get("K"), reads]).toEqual(["one", "one", 2]);
    await store.set("K", "two");
    expect([await store.get("K"), reads]).toEqual(["two", 3]);
  });
});
