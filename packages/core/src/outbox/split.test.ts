import { describe, expect, it } from "vitest";
import { splitText } from "./split.js";

describe("splitText", () => {
  it("keeps short text whole", () => {
    expect(splitText("xin chào")).toEqual(["xin chào"]);
  });
  it("splits 3 lines of 1000 characters into 3 parts, none over 1800", () => {
    const line = "a".repeat(1000);
    const parts = splitText([line, line, line].join("\n"));
    expect(parts).toHaveLength(3);
    expect(parts.every((p) => p.length <= 1800)).toBe(true);
  });
  it("packs short lines together and breaks only at line boundaries", () => {
    const text = Array.from({ length: 10 }, (_, i) => `dòng ${i} ${"x".repeat(300)}`).join("\n");
    const parts = splitText(text);
    expect(parts.join("\n")).toBe(text);
    expect(parts.every((p) => p.length <= 1800)).toBe(true);
    expect(parts.length).toBe(2);
  });
  it("cuts a single line that is longer than the limit", () => {
    const parts = splitText("b".repeat(4000), 1800);
    expect(parts.map((p) => p.length)).toEqual([1800, 1800, 400]);
  });
  it("flushes what came before an over-long line", () => {
    const parts = splitText(`ngắn\n${"c".repeat(2000)}\ncuối`, 1800);
    expect(parts).toEqual(["ngắn", "c".repeat(1800), "c".repeat(200) + "\ncuối"]);
  });
});
