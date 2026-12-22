import { describe, expect, it } from "vitest";
import { z } from "zod";
import { argsSchemaFor, isVerbatim, showsAll, type Tool } from "./tools.js";

const tool = (over: Partial<Tool["info"]> = {}): Tool => ({
  info: { id: "x", args: z.object({}), ...over }, summary: { id: "x", feature: "f" }, where: "run",
  intent: { label: { vi: "Dừng gửi", en: "Stop sending" }, example: { vi: "dừng gửi", en: "stop sending" } },
});
const shows = (sentence: string, args: Record<string, unknown>, verbatim: string[] = ["text"]): boolean => showsAll(sentence, tool({ verbatim }), args);

describe("his own sentence as a read-back", () => {
  it("is enough when it shows the exact words and where they go", () => {
    expect(shows("Em gửi B1.1: “Mai nghỉ nhé” nhé cô?", { targets: "B1.1", text: "Mai nghỉ nhé" })).toBe(true);
    expect(shows("Em gửi B1.1: “Mai lớp nghỉ”?", { targets: "B1.1", text: "Mai nghỉ nhé" })).toBe(false);
    expect(shows("Em gửi B1.11: “Mai nghỉ nhé”?", { targets: "B1.1", text: "Mai nghỉ nhé" })).toBe(false);
    expect(shows("Em gửi: “Lớp B1.2 mai nghỉ” nhé?", { targets: "B1.2", text: "Lớp B1.2 mai nghỉ" })).toBe(false);
  });
  it("is always enough when nothing is sent", () => {
    expect(shows("Vậy nhé cô?", { targets: "B1.1" }, [])).toBe(true);
  });
});

describe("what the person said", () => {
  it("is verbatim only letter for letter", () => {
    expect(isVerbatim("“Mai nghỉ nhé”", "nhắn lớp B1.7 là Mai nghỉ nhé")).toBe(true);
    expect(isVerbatim("mai nghi nhe", "nhắn lớp B1.7 là Mai nghỉ nhé")).toBe(false);
  });
  it("never shows the model the nonce", () => {
    expect(argsSchemaFor(z.object({ a: z.string(), nonce: z.string().default("n") }))).toMatchObject({ properties: { a: { type: "string" } }, required: ["a"] });
    expect(JSON.stringify(argsSchemaFor(z.object({ nonce: z.string() })))).not.toContain("nonce");
  });
});
