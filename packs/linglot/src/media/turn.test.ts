import { describe, expect, it } from "vitest";
import { bitmapWork } from "./turn.js";

const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe("bitmapWork", () => {
  it("does one job after the other, a job within a job at once, and goes on after one that failed", async () => {
    const said: string[] = [];
    const part = bitmapWork(async (name: string) => {
      said.push(`${name} part`);
      await pause(5);
    });
    const job = bitmapWork(async (name: string, fails = false) => {
      said.push(`${name} begins`);
      await pause(10);
      await part(name);
      said.push(`${name} ends`);
      if (fails) throw new Error(name);
      return name;
    });
    const all = await Promise.allSettled([job("a"), job("b", true), part("c"), job("d")]);
    expect(said).toEqual(["a begins", "a part", "a ends", "b begins", "b part", "b ends", "c part", "d begins", "d part", "d ends"]);
    expect(all.map((x) => (x.status === "fulfilled" ? x.value : (x.reason as Error).message))).toEqual(["a", "b", undefined, "d"]);
  });
});
