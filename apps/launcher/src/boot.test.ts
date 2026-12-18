import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runBoot } from "./boot.js";

let dir: string;
let t: number;
const ran: string[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "Linglot Test boot "));
  t = 0;
  ran.length = 0;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const deps = (behave: (version: string) => { code: number; takes: number }) => ({
  run: (file: string) => {
    const version = file.slice(dir.length + 1).split(/[\\/]/)[0]!;
    ran.push(version);
    const b = behave(version);
    t += b.takes;
    return Promise.resolve(b.code);
  },
  now: () => t,
  log: () => undefined,
});
const pointer = (v: string): void => writeFileSync(join(dir, "current.txt"), `${v}\n`);

describe("boot shim", () => {
  it("runs the launcher the pointer names and passes its exit code on", async () => {
    pointer("1.0.0");
    expect(await runBoot(dir, deps(() => ({ code: 75, takes: 3_600_000 })))).toBe(75);
    expect(ran).toEqual(["1.0.0"]);
  });

  it("a new launcher that exits at once, twice, is replaced by the old one and the pointer is reverted", async () => {
    pointer("1.0.0");
    await runBoot(dir, deps(() => ({ code: 75, takes: 3_600_000 })));
    ran.length = 0;
    pointer("2.0.0");
    const code = await runBoot(dir, deps((v) => (v === "2.0.0" ? { code: 1, takes: 1_000 } : { code: 0, takes: 3_600_000 })));
    expect(ran).toEqual(["2.0.0", "2.0.0", "1.0.0"]);
    expect(code).toBe(0);
    expect(readFileSync(join(dir, "current.txt"), "utf8").trim()).toBe("1.0.0");
  });

  it("keeps a new launcher that runs for a minute", async () => {
    pointer("1.0.0");
    await runBoot(dir, deps(() => ({ code: 75, takes: 3_600_000 })));
    pointer("2.0.0");
    await runBoot(dir, deps(() => ({ code: 75, takes: 61_000 })));
    ran.length = 0;
    await runBoot(dir, deps(() => ({ code: 1, takes: 1_000 })));
    expect(ran).toEqual(["2.0.0"]);
    expect(readFileSync(join(dir, "current.txt"), "utf8").trim()).toBe("2.0.0");
  });

  it("does not roll back a first-ever launcher", async () => {
    pointer("1.0.0");
    mkdirSync(dir, { recursive: true });
    expect(await runBoot(dir, deps(() => ({ code: 1, takes: 100 })))).toBe(1);
    expect(ran).toEqual(["1.0.0"]);
  });

  it("falls back to the last launcher it ran when current.txt is empty, repairs it and leaves a warn alert", async () => {
    const root = mkdtempSync(join(tmpdir(), "Linglot Test boot root "));
    try {
      const bin = join(root, "bin", "launcher");
      mkdirSync(join(bin, "1.0.0"), { recursive: true });
      writeFileSync(join(bin, "1.0.0", "launcher.mjs"), "");
      writeFileSync(join(bin, "current.txt"), "1.0.0\n");
      const d = { run: (): Promise<number> => Promise.resolve(0), now: () => t, log: () => undefined };
      t = 0;
      await runBoot(bin, { ...d, run: () => ((t += 3_600_000), Promise.resolve(0)) });
      writeFileSync(join(bin, "current.txt"), "");
      const ranFiles: string[] = [];
      await runBoot(bin, { ...d, run: (f) => (ranFiles.push(f), Promise.resolve(0)) });
      expect(ranFiles).toEqual([join(bin, "1.0.0", "launcher.mjs")]);
      expect(readFileSync(join(bin, "current.txt"), "utf8").trim()).toBe("1.0.0");
      const files = readdirSync(join(root, "data", "alerts", "pending"));
      expect(files).toHaveLength(1);
      expect(readFileSync(join(root, "data", "alerts", "pending", files[0]!), "utf8")).toContain("1.0.0");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("carries on without revert protection when boot-state.json cannot be saved", async () => {
    pointer("1.0.0");
    mkdirSync(join(dir, "boot-state.json"));
    expect(await runBoot(dir, deps(() => ({ code: 0, takes: 1_000 })))).toBe(0);
    expect(ran).toEqual(["1.0.0"]);
  });
});
