import { describe, expect, it } from "vitest";
import { z } from "zod";
import { argsLine, argsSchemaFor, isGrounded, isVerbatim, readBackFit, type Tool } from "./tools.js";

const now = new Date("2026-12-21T03:00:00Z");
const tool = (over: Partial<Tool["info"]> = {}): Tool => ({
  info: { id: "x", args: z.object({}), ...over }, summary: { id: "x", feature: "f" }, where: "run",
  intent: { label: { vi: "Dừng gửi", en: "Stop sending" }, example: { vi: "dừng gửi", en: "stop sending" }, triggers: [] },
});
const fit = (sentence: string, args: Record<string, unknown>, verbatim: string[] = []): string => readBackFit(sentence, tool({ verbatim }), args, now).fit;

describe("his own sentence as a read-back", () => {
  it("names targets as whole words", () => {
    expect(fit("Em gửi lớp B1.1 nhé cô?", { targets: "B1.1" })).toBe("ok");
    expect(fit("Em gửi lớp B1.11 nhé cô?", { targets: "B1.1" })).toBe("add");
    expect(fit("Em gửi lớp B1.1 nhé cô?", { targets: "B1.1, B1.2" })).toBe("add");
    expect(fit("Em không nhắc bạn Lan nữa nhé?", { student: "An" })).toBe("add");
  });
  it("wants the phrase itself for a wide target", () => {
    expect(fit("Em gửi hết nhé cô?", { targets: "tất cả nhóm chính" })).toBe("add");
    expect(fit("Em gửi tất cả các nhóm chính nhé cô?", { targets: "tất cả nhóm chính" })).toBe("ok");
  });
  it("compares the whole date, or the nearest such day without a year", () => {
    expect(fit("Em dời sang 5/1 nhé?", { date: "2027-01-05" })).toBe("ok");
    expect(fit("Em dời sang 5/1 nhé?", { date: "2026-01-05" })).toBe("add");
    expect(fit("Em dời sang 5/1/2026 nhé?", { date: "2027-01-05" })).toBe("add");
  });
  it("is dropped when it asks nothing or quotes other words, and a class inside the text is no target", () => {
    expect(fit("Em gửi lớp B1.1 rồi cô.", { targets: "B1.1" })).toBe("drop");
    expect(fit("Em gửi B1.1: “Mai lớp nghỉ”?", { targets: "B1.1", text: "Mai nghỉ nhé" }, ["text"])).toBe("drop");
    expect(fit("Em gửi: “Lớp B1.2 mai nghỉ” nhé?", { targets: "B1.2", text: "Lớp B1.2 mai nghỉ" }, ["text"])).toBe("add");
  });
  it("names a command without values by its own words", () => {
    expect(fit("Em dừng gửi hết tin đi nhé cô?", {})).toBe("ok");
    expect(fit("Vậy nhé cô?", {})).toBe("add");
  });
});

describe("what the person said", () => {
  it("is verbatim only letter for letter, and grounded as whole names", () => {
    expect(isVerbatim("“Mai nghỉ nhé”", "nhắn lớp B1.7 là Mai nghỉ nhé")).toBe(true);
    expect(isVerbatim("mai nghi nhe", "nhắn lớp B1.7 là Mai nghỉ nhé")).toBe(false);
    expect(isGrounded("B1.7, B2.2", "nhắn lớp b1.7 với B2.2.")).toBe(true);
    expect(isGrounded("B1.1", "lớp B1.11 sao rồi")).toBe(false);
    expect(isGrounded("tất cả nhóm chính", "nhắn hết các lớp")).toBe(true);
  });
  it("lists a tool's arguments in short", () => {
    expect(argsLine(z.object({ classId: z.string(), week: z.enum(["this", "last"]).optional(), n: z.number().optional(), nonce: z.string() }))).toBe("classId (bắt buộc), week: this|last, n: number");
    expect(argsLine(z.object({ nonce: z.string() }))).toBe("");
  });
  it("never shows the model the nonce", () => {
    expect(argsSchemaFor(z.object({ a: z.string(), nonce: z.string().default("n") }))).toMatchObject({ properties: { a: { type: "string" } }, required: ["a"] });
    expect(JSON.stringify(argsSchemaFor(z.object({ nonce: z.string() })))).not.toContain("nonce");
  });
});
