import { describe, expect, it } from "vitest";
import { alignKey } from "./printed-key.js";

describe("alignKey", () => {
  const key = (...exercises: string[]) => exercises.map((exercise) => ({ exercise, item: "1", answers: [exercise] }));
  const found = (said: string, ...exercises: string[]) => alignKey(key(...exercises), [{ exercise: said, item: "1" }])[0]?.answers[0];

  it("finds the exercise when one side has less of its heading, unless two could be meant", () => {
    expect(found("Vocabulary 1", "grammar 1", "vocabulary 1")).toBe("vocabulary 1");
    expect(found("Vocabulary 1", "1", "2")).toBe("1");
    expect(found("Grammar 8", "unit 1 grammar 8", "unit 1 vocabulary 3")).toBe("unit 1 grammar 8");
    expect(found("Vocabulary 3", "unit 1 vocabulary 3", "unit 3 vocabulary 3")).toBeUndefined();
    expect(found("Reading 1", "grammar 1", "vocabulary 1")).toBeUndefined();
    expect(found("1", "grammar 1", "vocabulary 1")).toBeUndefined();
    const both = alignKey(key("grammar 1", "vocabulary 1"), [{ exercise: "1", item: "1" }, { exercise: "Vocabulary 1", item: "1" }]);
    expect(both.map((i) => i.answers[0])).toEqual(["grammar 1", "vocabulary 1"]);
  });
});
