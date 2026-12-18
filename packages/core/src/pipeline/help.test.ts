import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { renderHelp } from "./pipeline.js";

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
    expect(help.en).toContain("Linglot assistant");
  });
});
