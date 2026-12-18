import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readPointer, writePointer } from "./pointer.js";

let root: string;
beforeEach(() => void (root = mkdtempSync(join(tmpdir(), "Linglot Test dữ liệu "))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("pointer", () => {
  it("is null when there is no current.txt", () => expect(readPointer(root)).toBeNull());

  it("round-trips a version, in a folder with spaces and Vietnamese letters", () => {
    writePointer(root, "1.2.3");
    expect(readPointer(root)).toBe("1.2.3");
    expect(readFileSync(join(root, "current.txt"), "utf8").trim()).toBe("1.2.3");
  });

  it("leaves the old pointer readable when interrupted between the temp write and the rename", () => {
    writePointer(root, "1.0.0");
    expect(() =>
      writePointer(root, "2.0.0", {
        writeFileSync: (p, d) => writeFileSync(p, d),
        renameSync: () => {
          throw new Error("power cut");
        },
      }),
    ).toThrow("power cut");
    expect(readPointer(root)).toBe("1.0.0");
  });

  it("ignores a half-written temp file and rejects odd names", () => {
    writePointer(root, "1.0.0");
    writeFileSync(join(root, "current.txt.tmp"), "2.0");
    expect(readPointer(root)).toBe("1.0.0");
    expect(() => writePointer(root, "..\\evil")).toThrow();
    writeFileSync(join(root, "current.txt"), "..\\evil");
    expect(readPointer(root)).toBeNull();
  });
});
