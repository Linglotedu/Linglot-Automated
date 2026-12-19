import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { AiCallOpts, AiInput } from "../ai/types.js";
import { PERSONA_DEFAULTS } from "../i18n/persona.js";
import { toneFor } from "../i18n/tone.js";
import { vnDate } from "../time/vn-time.js";
import { CHAT_DEFAULTS, ChatLimiter, ChatMemory, ChatWriter, chatContext, isSmallTalk, looksEnglish, screenChatReply, type ChatRequest } from "./chat.js";

const PROMPT = readFileSync(fileURLToPath(new URL("../../../ai/prompts/chat.v1.md", import.meta.url)), "utf8");

/** A writer AI that answers with `reply` (or throws it), keeping what it was given. */
function writerAi(reply: string | Error) {
  const calls: { input: AiInput; o: AiCallOpts }[] = [];
  return {
    calls,
    write: (input: AiInput, o: AiCallOpts): Promise<string> => {
      calls.push({ input, o });
      return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
    },
  };
}

const clock = { now: () => vnDate(2026, 12, 21, 10, 0), setTimer: () => () => undefined };
const log = { info: () => undefined, warn: () => undefined };
const req = (o: Partial<ChatRequest> = {}): ChatRequest => ({
  text: "cảm ơn Vinh nhé", audience: "staff", tone: toneFor("staff"), persona: "Vinh", lang: "vi", history: [], maxChars: CHAT_DEFAULTS.maxChars, ...o,
});

describe("screenChatReply: the chat rules in code", () => {
  const staff = { audience: "staff" as const, maxChars: 220 };
  it("turns CHECK, a number or a promise into “I'll check”, never a made-up answer", () => {
    expect(screenChatReply("CHECK", staff)).toEqual({ kind: "check" });
    expect(screenChatReply("Dạ lớp mình học lúc 18:00 thứ Hai ạ", staff)).toEqual({ kind: "check" });
    expect(screenChatReply("Dạ em hứa sẽ hoàn tiền cho chị ạ", staff)).toEqual({ kind: "check" });
    expect(screenChatReply("Sure, the fee is the same as last month", staff)).toEqual({ kind: "check" });
  });
  it("never sends a reply that says or denies it is a bot", () => {
    expect(screenChatReply("Em là bot nên không ăn tối ạ", staff).kind).toBe("silent");
    expect(screenChatReply("Em là người thật mà anh", staff).kind).toBe("silent");
    expect(screenChatReply("", staff).kind).toBe("silent");
  });
  it("keeps one emoji (none for parents), two sentences, and the length limit", () => {
    expect(screenChatReply("Dạ không có gì ạ 😄🎉", staff)).toEqual({ kind: "reply", text: "Dạ không có gì ạ 😄" });
    expect(screenChatReply("Dạ không có gì ạ 😄", { audience: "parent", maxChars: 220 })).toEqual({ kind: "reply", text: "Dạ không có gì ạ" });
    expect(screenChatReply("Một. Hai. Ba.", staff)).toEqual({ kind: "reply", text: "Một. Hai." });
    expect(screenChatReply(`${"a".repeat(50)}. ${"b".repeat(50)}.`, { audience: "staff", maxChars: 60 })).toEqual({ kind: "reply", text: `${"a".repeat(50)}.` });
    expect(screenChatReply("x".repeat(300), staff).kind).toBe("silent");
  });
});

describe("ChatLimiter: cooldown and daily cap per thread", () => {
  it("allows one reply per cooldown and stops at the daily cap; a new day starts again", () => {
    const l = new ChatLimiter();
    const s = { cooldownSeconds: 120, dailyPerThread: 2 };
    const t0 = vnDate(2026, 12, 21, 10, 0);
    expect(l.may("g", t0, s)).toBe(true);
    l.note("g", t0);
    expect(l.may("g", new Date(t0.getTime() + 60_000), s)).toBe(false);
    expect(l.may("other", t0, s)).toBe(true);
    const t1 = new Date(t0.getTime() + 121_000);
    expect(l.may("g", t1, s)).toBe(true);
    l.note("g", t1);
    expect(l.may("g", new Date(t1.getTime() + 600_000), s)).toBe(false);
    expect(l.may("g", vnDate(2026, 12, 22, 9, 0), s)).toBe(true);
    expect(new ChatLimiter().may("g", t0, { cooldownSeconds: 0, dailyPerThread: 0 })).toBe(false);
  });
});

describe("the writer's prompt and context", () => {
  it("carries Vinh's busy backstory and a list of Linglot chores, and the CHECK rule", () => {
    expect(PROMPT).toContain("## Who Vinh is");
    expect(PROMPT).toMatch(/will eat later/);
    expect(PROMPT).toMatch(/checking homework submissions/);
    expect(PROMPT).toMatch(/write exactly CHECK/);
  });

  it("gives the tone and forms of address per audience, and only text lines, never names or ids", () => {
    const staff = chatContext({ audience: "staff", tone: toneFor("staff"), persona: "Vinh", lang: "vi", history: [{ from: "person", text: "chào em" }, { from: "me", text: "Dạ em chào anh/chị ạ" }] });
    expect(staff).toContain('call yourself "em" and the reader "anh/chị"');
    expect(staff).toContain("easy-going");
    expect(staff).toContain("Them: chào em\nVinh: Dạ em chào anh/chị ạ");
    const titled = toneFor("staff", { ...PERSONA_DEFAULTS, titles: { "zalo-lan": "cô" } }, "zalo-lan");
    expect(titled).toContain('the reader "cô"');
    const parent = chatContext({ audience: "parent", tone: toneFor("parent"), persona: "Vinh", lang: "vi", history: [] });
    expect(parent).toContain("Reader: a parent");
    expect(parent).toMatch(/professional, polite/);
    expect(parent).toContain('call yourself "em" and the reader "anh/chị"');
    const student = chatContext({ audience: "student", tone: toneFor("student"), persona: "Vinh", lang: "en", history: [] });
    expect(student).toContain('call yourself "anh" and the reader "em"');
    expect(student).toMatch(/tease/);
    expect(student).toContain("Language: en");
  });

  it("keeps at most the last three lines of a conversation", () => {
    const m = new ChatMemory(3);
    for (const t of ["1", "2", "3", "4"]) m.add("g", { from: "person", text: t });
    expect(m.recent("g").map((l) => l.text)).toEqual(["2", "3", "4"]);
  });
});

describe("ChatWriter", () => {
  it("asks the writer tier with the message and the context, and screens the answer", async () => {
    const ai = writerAi("Dạ không có gì đâu anh/chị, em đang dở đống bài nộp, xong em ăn sau 😄");
    const w = new ChatWriter({ ai, clock, log, timeoutMs: () => 10_000 });
    expect(await w.write(req())).toEqual({ kind: "reply", text: "Dạ không có gì đâu anh/chị, em đang dở đống bài nộp, xong em ăn sau 😄" });
    expect(ai.calls[0]!.o).toEqual({ tier: "writer", feature: "core-chat", prompt: "chat" });
    expect(ai.calls[0]!.input.text).toBe("cảm ơn Vinh nhé");
  });

  it("turns a model that answers with a fact into “I'll check”", async () => {
    const w = new ChatWriter({ ai: writerAi("Mai lớp B1.7 vẫn học bình thường lúc 18h nhé"), clock, log, timeoutMs: () => 10_000 });
    expect(await w.write(req({ text: "Vinh ơi mai có học không" }))).toEqual({ kind: "check" });
  });

  it("is silent when the AI is down or over budget", async () => {
    const down = Object.assign(new Error("no key"), { name: "AiUnavailableError" });
    expect((await new ChatWriter({ ai: writerAi(down), clock, log, timeoutMs: () => 10_000 }).write(req())).kind).toBe("silent");
  });
});

describe("small talk and language", () => {
  it("knows a plain greeting or thanks", () => {
    for (const t of ["cảm ơn Vinh nhé", "Cam on em nhieu", "chào em", "thanks Vinh", "Hello!"]) expect(isSmallTalk(t), t).toBe(true);
    for (const t of ["kể chuyện cười đi", "cảm ơn, gửi lại tin hôm qua giúp", "trạng thái"]) expect(isSmallTalk(t), t).toBe(false);
  });
  it("answers in English only to English", () => {
    expect(looksEnglish("thanks, how are you doing?")).toBe(true);
    expect(looksEnglish("cảm ơn em")).toBe(false);
    expect(looksEnglish("cam on em")).toBe(false);
  });
});
