import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
        { from: "lan", text: "ừ cảm ơn em", ai: [{ reply: "Dạ không có gì cô." }] },
        { from: "hoa", text: "đi ăn thôi", ai: [{ silent: true }] },
        { from: "vinh", text: "Bài của Minh em chấm xong rồi ạ." },
        { from: "lan", text: "gửi lại chị xem", quote: 3, ai: [{ reply: "Dạ đây ạ." }] },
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
    // The same run with the prompts kept: nothing is called, and each turn's full input is in the file.
    expect(await runCli(["talk", "--file", file, "--print-prompt"], env)).toBe(0);
    const prompts = readFileSync(join(dir, "k.prompt.txt"), "utf8");
    expect(prompts).toContain("--- system ---\nEm là Vinh");
    expect(prompts).toContain("CÔNG CỤ");
    expect(prompts).toContain("TIN MỚI:\nVinh ơi hôm nay làm được gì rồi");
    // What he posted himself is quoted as his own.
    expect(prompts).toMatch(/ĐANG TRẢ LỜI \(QUOTE\) TIN NÀY \(của chính em, lúc 10:\d\d ngày 21\/12\) «Bài của Minh em chấm xong rồi ạ\.»/u);
    expect(out.join("\n").split("Vinh: Hôm nay em chưa gửi tin nào cô ạ.")).toHaveLength(3);
    expect(await runCli(["talk"], env)).toBe(64);
    expect(await runCli(["talk", "--file", file, "--live"], env)).toBe(1); // no key here: nothing is asked
  }, 60_000);
});
