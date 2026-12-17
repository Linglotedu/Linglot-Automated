import { describe, expect, it } from "vitest";
import { findBoundaryViolations, importSpecifiers } from "../../scripts/repo-checks/boundaries.js";
import { listRepoFiles, scanRepo } from "../../scripts/repo-checks/scan.js";
import { fixtureSources } from "./fixtures.js";

const RULES = [
  "no-zca-outside-channel",
  "core-not-pack",
  "feature-isolation",
  "no-raw-clock",
  "send-only-in-outbox",
  "launcher-no-deps",
  "no-ai-names",
] as const;

describe("boundary rules", () => {
  it.each(RULES)("%s is caught", (rule) => {
    const violations = findBoundaryViolations(fixtureSources(`boundaries/bad/${rule}`));
    expect(violations.map((v) => v.rule)).toContain(rule);
  });

  it.each(RULES)("%s fixture reports only its own rule", (rule) => {
    const violations = findBoundaryViolations(fixtureSources(`boundaries/bad/${rule}`));
    expect([...new Set(violations.map((v) => v.rule))]).toEqual([rule]);
  });

  it("clean fixtures (including every exemption) pass", () => {
    expect(findBoundaryViolations(fixtureSources("boundaries/good"))).toEqual([]);
  });

  it("exempts only the channel contract file, not the rest of the channel folder, from send-only-in-outbox", () => {
    const source = "export const f = (channel: { send(): void }) => channel.send();";
    const rules = (path: string): string[] => findBoundaryViolations([{ path, source }]).map((v) => v.rule);
    expect(rules("packages/core/src/channel/contract.ts")).toEqual([]);
    expect(rules("packages/core/src/channel/other.ts")).toEqual(["send-only-in-outbox"]);
  });

  it("flags a CLAUDE.md that is not at the repository root", () => {
    const rules = findBoundaryViolations([{ path: "docs/CLAUDE.md", source: "" }]).map((v) => v.rule);
    expect(rules).toEqual(["no-ai-names"]);
  });

  it("the real-repository scan actually sees the repository", () => {
    const files = listRepoFiles();
    expect(files).toContain("package.json");
    expect(files).toContain("scripts/repo-checks/scan.ts");
    expect(files.some((f) => f.startsWith("test/repo/fixtures/"))).toBe(false);
    expect(files.some((f) => f.startsWith("node_modules/"))).toBe(false);
  });

  it("the real repository is clean", () => {
    expect(scanRepo()).toEqual([]);
  });
});

describe("importSpecifiers", () => {
  it.each([
    ["import type", `import type { A } from "x-type";`, "x-type"],
    ["export from", `export { a } from "x-export";`, "x-export"],
    ["export * from", `export * from "x-star";`, "x-star"],
    ["multi-line", `import {\n  a,\n  b,\n} from "x-multi";`, "x-multi"],
    ["bare import", `import "x-bare";`, "x-bare"],
    ["dynamic import", `const m = await import("x-dyn");`, "x-dyn"],
    ["dynamic import with options", `await import("x-json", { with: { type: "json" } });`, "x-json"],
  ])("finds %s", (_name, source, expected) => {
    expect(importSpecifiers(source)).toEqual([expected]);
  });

  // The source is assembled so that this file does not itself contain the forbidden import.
  it("catches a dynamic zca-js import outside the channel package", () => {
    const rules = findBoundaryViolations([{ path: "packages/core/src/x.ts", source: ["await import(\"", "zca-js", "\");"].join("") }]).map((v) => v.rule);
    expect(rules).toEqual(["no-zca-outside-channel"]);
  });
});
