import { describe, expect, it } from "vitest";
import { findEncodingViolations } from "../../scripts/repo-checks/encoding.js";
import { fixtureFiles } from "./fixtures.js";

const RULES = ["crlf", "ps1-bom"] as const;

describe("encoding rules", () => {
  it.each(RULES)("%s is caught", (rule) => {
    const violations = findEncodingViolations(fixtureFiles(`encoding/bad/${rule}`));
    expect(violations.map((v) => v.rule)).toEqual([rule]);
  });

  it("clean fixtures pass", () => {
    expect(findEncodingViolations(fixtureFiles("encoding/good"))).toEqual([]);
  });

  it("ignores other file types", () => {
    expect(findEncodingViolations([{ path: "a.ts", bytes: Buffer.from("x\ny\n") }])).toEqual([]);
  });
});
