import { describe, expect, it } from "vitest";
import { SKILLS } from "../src/conversation/skills.js";
import { createLinglotPack } from "../src/index.js";

describe("the parts he opens", () => {
  it("hold every tool of the staff once, and nothing that does not exist", () => {
    const tools = createLinglotPack().features.flatMap((f) => f.actions ?? []).filter((a) => a.internal !== true && a.hiddenFromHelp !== true && a.family === undefined && a.outsider !== true).map((a) => a.id);
    const listed = [...SKILLS.always, ...SKILLS.skills.flatMap((s) => s.tools)];
    expect([...listed].sort()).toEqual([...tools].sort());
  });
});
