import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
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
  it("writes the file and leaves no temporary one behind", async () => {
    const file = join(dir, "s.enc");
    await atomicWrite(file, "SECRET");
    expect(readFileSync(file, "utf8")).toBe("SECRET");
    expect(readdirSync(dir)).toEqual(["s.enc"]);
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
