import { describe, expect, it } from "vitest";
import { z } from "zod";
import { FakeAi } from "./fake-ai.js";

const opts = { tier: "fast", feature: "test", prompt: "p" } as const;

describe("FakeAi", () => {
  it("answers the first matching rule and records the calls", async () => {
    const ai = new FakeAi()
      .reply(/điểm danh/, { present: ["Mai"] })
      .reply((i) => i.images !== undefined, "ảnh")
      .reply(/viết/, "Chào cả lớp")
      .reply(/loại/, { choice: "bai-tap", confidence: 0.8 });
    expect(await ai.extract(z.object({ present: z.array(z.string()) }), { text: "điểm danh hôm nay" }, opts)).toEqual({ present: ["Mai"] });
    expect(await ai.write({ images: ["a.png"] }, { ...opts, tier: "vision" })).toBe("ảnh");
    expect(await ai.write({ text: "viết lời chào" }, opts)).toBe("Chào cả lớp");
    expect(await ai.classify(["bai-tap", "khac"], { text: "loại gì" }, opts)).toEqual({ choice: "bai-tap", confidence: 0.8 });
    expect(ai.calls.map((c) => [c.method, c.tier])).toEqual([["extract", "fast"], ["write", "vision"], ["write", "fast"], ["classify", "fast"]]);
  });

  it("validates extract output against the schema and the options for classify", async () => {
    const ai = new FakeAi().reply(/x/, { wrong: 1 }).reply(/y/, "khong-co");
    await expect(ai.extract(z.object({ ok: z.string() }), { text: "x" }, opts)).rejects.toThrow();
    await expect(ai.classify(["a", "b"], { text: "y" }, opts)).rejects.toThrow(/options/);
  });

  it("fails when nothing matches or when told to fail", async () => {
    const ai = new FakeAi();
    await expect(ai.write({ text: "gì đó" }, opts)).rejects.toThrow(/no reply/);
    ai.failWith(new Error("hết hạn mức"));
    await expect(ai.write({ text: "gì đó" }, opts)).rejects.toThrow("hết hạn mức");
    expect(ai.calls).toHaveLength(2);
  });
});
