import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isYesAnswer, renderHelp } from "./pipeline.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("renderHelp", () => {
  it("reads the template from the given assets folder (a bundle has no templates beside its code)", () => {
    const assets = mkdtempSync(join(tmpdir(), "linglot-help-"));
    dirs.push(assets);
    cpSync(join(import.meta.dirname, "..", "..", "templates"), join(assets, "templates"), { recursive: true });
    const file = join(assets, "templates", "vi", "help.md");
    writeFileSync(file, `BUNDLE ${readFileSync(file, "utf8")}`);
    expect(renderHelp(["a.b"], join(assets, "templates")).vi).toContain("BUNDLE");
  });

  it("falls back to the package's own templates", () => {
    const help = renderHelp(["a.b"]);
    expect(help.vi.length).toBeGreaterThan(0);
    expect(help.en).toContain("I am {{myName}} at Linglot"); // the outbox fills in the persona's name
  });
});

describe("isYesAnswer (the answer to \"Did you mean…?\")", () => {
  const names = ["linglot", "bot"];
  it.each(["đúng", "Đúng.", "dạ đúng ạ", "đúng rồi nhé", "vâng, đúng rồi", "Correct.", "right", "cô ơi đúng", "Linglot ơi, đúng rồi", "phải", "đúng vậy", "đúng rồi cô", "dạ đúng rồi cô ạ", "đúng rồi chị", "đúng rồi em", "đúng đấy", "đúng thế", "phải đấy", "chính xác", "Chính xác ạ", "Linglot đúng rồi cô"])("takes %j as yes", (text) => {
    expect(isYesAnswer(text, names)).toBe(true);
  });
  it.each(["dạ đừng ạ", "đừng nhé", "em đừng", "đừng", "dùng", "dung", "đúng hả?", "đúng à?", "đúng à", "phải à?", "phải hả cô?", "phải hả cô", "có phải", "đúng chưa", "phải không", "yes", "ok", "đúng không?", "cô đúng không", "có", "chính", "xác", "đúng cô hả"])(
    "never takes %j as yes",
    (text) => {
      expect(isYesAnswer(text, names)).toBe(false);
    },
  );
});
