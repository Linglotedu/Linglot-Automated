import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_RELEASE_REPO, readReleaseRepo } from "./machine.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "Linglot Test dữ liệu thử nghiệm "));
  mkdirSync(join(dir, "config"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const yaml = (text: string): void => writeFileSync(join(dir, "config", "machine.yaml"), text);

describe("readReleaseRepo", () => {
  it("reads the top-level releaseRepo of machine.yaml, quoted or not, with a comment", () => {
    yaml("host: windows\nreleaseRepo: someone/Linglot-Fork # mine\nadminPort: 47800\n");
    expect(readReleaseRepo(dir)).toBe("someone/Linglot-Fork");
    yaml('host: windows\r\nreleaseRepo: "a.b/c_d"\r\n');
    expect(readReleaseRepo(dir)).toBe("a.b/c_d");
  });

  it("falls back to the default without a file, without the key, or with a value that is not owner/name", () => {
    expect(readReleaseRepo(dir)).toBe(DEFAULT_RELEASE_REPO);
    yaml("host: windows\nnested:\n  releaseRepo: x/y\n");
    expect(readReleaseRepo(dir)).toBe(DEFAULT_RELEASE_REPO);
    yaml("releaseRepo: ../evil\n");
    expect(readReleaseRepo(dir)).toBe(DEFAULT_RELEASE_REPO);
  });
});
