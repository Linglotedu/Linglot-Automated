import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { vnDate } from "@linglot/core";
import { createLinglotPack } from "@linglot/pack-linglot";
import type { CliEnv } from "./env.js";
import { runCli } from "./run.js";

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

describe("talk", () => {
  it("runs a scripted conversation through the real pipeline and prints each answer, without a data folder", async () => {
    dir = mkdtempSync(join(tmpdir(), "talk-"));
    const file = join(dir, "k.json");
    writeFileSync(file, JSON.stringify({
      messages: [
        { from: "lan", name: "Cô Lan", role: "bql", text: "Vinh ơi hôm nay làm được gì rồi", ai: [{ tools: [{ action: "control.sentToday", args: {} }] }, { reply: "Hôm nay em chưa gửi tin nào cô ạ." }] },
        { from: "lan", text: "ừ cảm ơn em", ai: [{ silent: true }, { reply: "Dạ không có gì cô." }] },
        { from: "hoa", text: "đi ăn thôi" },
      ],
    }));
    const out: string[] = [];
    const env = {
      out: (l: string) => void out.push(l), err: (l: string) => void out.push(`ERR ${l}`), dataDir: join(dir, "none"), root: dir, version: "t",
      assetsRoot: dirname(dirname(fileURLToPath(import.meta.resolve("@linglot/core")))), clock: { now: () => vnDate(2026, 12, 21, 10, 0) }, pack: createLinglotPack(),
    } as unknown as CliEnv;
    expect(await runCli(["talk", "--file", file], env)).toBe(0);
    const text = out.join("\n");
    expect(text).toContain("Vinh: Hôm nay em chưa gửi tin nào cô ạ.");
    expect(text).toContain("Vinh: Dạ không có gì cô.");
    expect(text).toContain("đi ăn thôi\n  (Vinh im lặng)");
    expect(text).toContain("Không gửi gì ra Zalo");
    expect(await runCli(["talk"], env)).toBe(64);
    expect(await runCli(["talk", "--file", file, "--live"], env)).toBe(1); // no key here: nothing is asked
  }, 60_000);
});
