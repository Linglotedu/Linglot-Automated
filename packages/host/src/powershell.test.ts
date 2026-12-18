import { describe, expect, it } from "vitest";
import { psInput } from "./powershell.js";

describe("psInput", () => {
  it("always ends the script with one blank line, whatever it ended with", () => {
    expect(psInput(["a", "b"])).toBe("a\nb\n\n");
    expect(psInput(["a\n", ""])).toBe("a\n\n");
    expect(psInput(["a\n\n\n"])).toBe("a\n\n");
  });
});
