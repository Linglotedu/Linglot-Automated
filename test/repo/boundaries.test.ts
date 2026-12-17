import { describe, expect, it } from "vitest";
import { findBoundaryViolations } from "../../scripts/repo-checks/boundaries.js";
import { scanRepo } from "../../scripts/repo-checks/scan.js";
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

  it("flags a CLAUDE.md that is not at the repository root", () => {
    const rules = findBoundaryViolations([{ path: "docs/CLAUDE.md", source: "" }]).map((v) => v.rule);
    expect(rules).toEqual(["no-ai-names"]);
  });

  it("the real repository is clean", () => {
    expect(scanRepo()).toEqual([]);
  });
});
