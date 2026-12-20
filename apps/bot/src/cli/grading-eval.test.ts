import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { vnDate, type AiInput } from "@linglot/core";
import { createLinglotPack, type LinglotServices } from "@linglot/pack-linglot";
import { createTestBot, type TestBot } from "@linglot/testkit/test-bot";
import type { CliEnv } from "./env.js";
import { runCli } from "./run.js";

/**
 * `grading-eval --folder` (Phase 3 plan, Task 9) on two drawn pages with the fake AI: it prints the agreement per level,
 * writes the result the level gate reads, and prints no answer or name.
 */

let tb: TestBot | undefined;
let folder: string | undefined;
afterEach(async () => {
  await tb?.close();
  tb = undefined;
  if (folder !== undefined) rmSync(folder, { recursive: true, force: true });
  folder = undefined;
});

/** A white page as a PNG, drawn here (no photo of real work ever enters the repository). */
function whitePng(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.writeUInt8(8, 8); // bit depth
  ihdr.writeUInt8(2, 9); // RGB
  const row = Buffer.alloc(1 + width * 3, 0xff);
  row[0] = 0;
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

function page(dir: string, truth: unknown): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "anh.png"), whitePng(600, 800));
  writeFileSync(join(dir, "truth.json"), JSON.stringify(truth));
}

const read = (items: [string, string, number][]) => ({ page: null, exercises: [{ exercise: "1", items: items.map(([item, answer, confidence]) => ({ item, answer, confidence })) }] });

describe("grading-eval", () => {
  it("prints the agreement per level on two drawn pages and writes the result the gate reads", async () => {
    tb = await createTestBot({ pack: createLinglotPack(), start: vnDate(2026, 12, 20, 10, 0), heartbeatMs: 3_600_000 });
    folder = mkdtempSync(join(tmpdir(), "bo-cham-thu-"));
    // Page 24: the teacher marked 1, 3, 4 right and 2 wrong; the bot reads item 4 as "eat": 3 of 4 items agree.
    page(join(folder, "b2", "trang-24"), {
      level: "B2",
      page: 24,
      items: [
        { exercise: "1", item: "1", answers: ["went"], verdict: "right" },
        { exercise: "1", item: "2", answers: ["went"], verdict: "wrong" },
        { exercise: "1", item: "3", answers: ["saw"], verdict: "right" },
        { exercise: "1", item: "4", answers: ["ate"], verdict: "right" },
      ],
    });
    // Page 25: both right; the bot is unsure of item 2 (never counted wrong), and item 3 is an open question read for meaning: 2 of 2.
    page(join(folder, "b2", "trang-25"), {
      level: "B2",
      page: 25,
      items: [
        { exercise: "1", item: "1", answers: ["is"], verdict: "right" },
        { exercise: "1", item: "2", answers: ["are"], verdict: "right" },
        { exercise: "1", item: "3", answers: ["I like tea."], verdict: "right", open: true },
      ],
    });
    // A folder whose truth is not in the format is named by its number and not counted.
    mkdirSync(join(folder, "z-hong"));
    writeFileSync(join(folder, "z-hong", "truth.json"), JSON.stringify({ level: "B2" }));
    const sys = (input: AiInput): string => input.system ?? "";
    tb.ai.reply((i) => sys(i).includes("page 24"), read([["1", "went", 0.95], ["2", "goed", 0.95], ["3", "saw", 0.95], ["4", "eat", 0.95]]));
    tb.ai.reply((i) => sys(i).includes("page 25"), read([["1", "is", 0.95], ["2", "are", 0.4], ["3", "I love tea.", 0.95]]));
    tb.ai.reply((i) => (i.text ?? "").startsWith("OPEN ANSWERS:"), { items: [{ id: 1, verdict: "right" }] });

    const out: string[] = [];
    const err: string[] = [];
    const t = tb;
    const env = {
      out: (l: string) => void out.push(l),
      err: (l: string) => void err.push(l),
      root: t.dir,
      dataDir: t.dir,
      assetsRoot: t.dir,
      version: "0.1.0-test",
      clock: t.clock,
      ai: t.ai,
      pack: createLinglotPack(),
    } as unknown as CliEnv;
    expect(await runCli(["grading-eval", "--folder", folder, "--data", t.dir], env)).toBe(0);
    const text = [...out, ...err].join("\n");
    expect(out).toContain(
      "B2: 2 trang / pages; câu khớp / items agreed 5/6 (83.3 %); CHƯA ĐẠT / NOT PASSED (cần ≥ 98 % câu trên ≥ 30 trang / needs ≥ 98 % of items on ≥ 30 pages)",
    );
    expect(err.some((l) => l.startsWith("Trang thứ 3 không tính"))).toBe(true);
    // Numbers only: no answer the student wrote, no folder name.
    for (const word of ["goed", "eat", "trang-24", "z-hong", "went"]) expect(text).not.toContain(word);
    const pack = t.bot.services.plugins.ctxOf("grading")?.pack as LinglotServices;
    expect(pack.accuracy.evals.of("B2")).toMatchObject({ level: "B2", pages: 2, items: 6, itemsAgreed: 5 });
    expect(t.ai.calls.filter((c) => c.tier === "vision")).toHaveLength(2);
  }, 60_000);

  it("refuses without a folder", async () => {
    const err: string[] = [];
    const env = { out: () => undefined, err: (l: string) => void err.push(l), dataDir: tmpdir() } as unknown as CliEnv;
    expect(await runCli(["grading-eval"], env)).toBe(64);
    expect(err.join("\n")).toContain("grading-eval --folder");
  });
});
