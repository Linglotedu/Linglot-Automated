import { z } from "zod";
import type { AiClient } from "../ai/types.js";
import type { ToneAudience } from "../i18n/persona.js";
import type { Logger } from "../log/logger.js";
import type { SettingsRegistry } from "../settings/settings.js";
import type { Clock } from "../time/clock.js";
import { foldVi } from "../time/normalize-vi.js";
import { vnParts } from "../time/vn-time.js";

/**
 * Casual conversation with Vinh (docs/design/2026-12-19-vinh-conduct.md §5). The natural-language step decides that a
 * message aimed at the account is conversation (`chat`); this module writes the short reply with the writer tier and
 * holds it to the rules in code: no facts, no promises, never "I am a bot", short, few emoji, a cooldown and a daily cap
 * per thread. Anything unsure ends in silence or in "I'll check and get back to you" plus an alert for a person.
 */

export const CHAT_SCOPE = "chat";

export const chatSettingsSchema = z.object({
  /** Vinh answers greetings, thanks and small talk aimed at him. */
  enabled: z.boolean(),
  /** At most one chat reply per thread in this many seconds. */
  cooldownSeconds: z.number().int().min(0).max(3600),
  /** At most this many chat replies per thread per day (Vietnam time). */
  dailyPerThread: z.number().int().min(0).max(200),
  /** A reply longer than this (characters) is cut at a sentence end, or not sent. */
  maxChars: z.number().int().min(40).max(500),
});
export type ChatSettings = z.infer<typeof chatSettingsSchema>;
export const CHAT_DEFAULTS: ChatSettings = { enabled: true, cooldownSeconds: 120, dailyPerThread: 20, maxChars: 220 };

export function registerChatSettings(registry: SettingsRegistry): void {
  registry.register(CHAT_SCOPE, chatSettingsSchema, CHAT_DEFAULTS, {
    fields: {
      enabled: { labelVi: "Vinh trò chuyện xã giao (chào hỏi, cảm ơn, hỏi thăm)", labelEn: "Vinh makes small talk (greetings, thanks, how are you)", edit: "page" },
      cooldownSeconds: { labelVi: "Mỗi nhóm, hai câu trò chuyện cách nhau ít nhất (giây)", labelEn: "In one chat, at least this long between two small-talk replies (seconds)", edit: "page" },
      dailyPerThread: { labelVi: "Mỗi nhóm nhân viên hoặc tin riêng, số câu trò chuyện tối đa trong một ngày (nhóm phụ huynh: mục Trả lời phụ huynh)", labelEn: "In one staff chat or DM, most small-talk replies per day (family groups: see Answers to families)", edit: "page" },
      maxChars: { labelVi: "Độ dài tối đa của một câu trò chuyện (ký tự)", labelEn: "Longest small-talk reply (characters)", edit: "page" },
    },
  });
}

/** The chat settings in force, or the defaults where the scope is not registered (a bare test setup). */
export function chatSettingsOf(settings: Pick<SettingsRegistry, "effective">): ChatSettings {
  try {
    return settings.effective<ChatSettings>(CHAT_SCOPE);
  } catch {
    return CHAT_DEFAULTS;
  }
}

/** The prompt file (`packages/ai/prompts/chat.v<N>.md`) and the feature name the AI ledger records. */
export const CHAT_PROMPT = "chat";
export const CHAT_FEATURE = "core-chat";

/** A greeting or thanks with nothing else: with the AI down it gets silence, never the help text. */
export function isSmallTalk(text: string): boolean {
  const t = foldVi(text).replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/gu, " ").trim();
  return /^(?:(?:vinh|linglot|em|anh|chi|co|oi|a|nhe|nha|nhieu|qua|lam|minh|ban|da|vang|ha|ne|thay)\s)*(?:cam on|thanks?|thank you|thx|chao|xin chao|hello|hi|hey|good (?:morning|night|evening)|chuc ngu ngon|tam biet|bye)(?:\s(?:vinh|linglot|em|anh|chi|co|oi|a|nhe|nha|nhieu|qua|lam|minh|ban|nhe|nha|ne|you|so much|a lot|nhe em))*$/u.test(t);
}

/** True when the text reads as English (no Vietnamese letters, some common English words): the reply follows it. */
export function looksEnglish(text: string): boolean {
  if (/[ăâđêôơưàáảãạèéẻẽẹìíỉĩịòóỏõọùúủũụỳýỷỹỵ]/iu.test(text)) return false;
  return /\b(the|you|your|are|is|what|how|thanks|thank|hello|hi|good|morning|doing|have|did|do|i|we)\b/iu.test(text);
}

export type ChatLine = { from: "person" | "me"; text: string };

/** The last lines of each thread's conversation with Vinh (only messages to him and his replies), in memory. */
export class ChatMemory {
  private readonly lines = new Map<string, ChatLine[]>();
  constructor(private readonly keep = 3) {}

  recent(threadId: string): ChatLine[] {
    return [...(this.lines.get(threadId) ?? [])];
  }

  add(threadId: string, line: ChatLine): void {
    const all = [...(this.lines.get(threadId) ?? []), { from: line.from, text: line.text.slice(0, 300) }];
    this.lines.set(threadId, all.slice(-this.keep));
  }
}

/** One chat reply per thread per cooldown and at most `dailyPerThread` a day, so two people bantering cannot loop him. */
export class ChatLimiter {
  private readonly byThread = new Map<string, { last: number; day: string; count: number }>();

  private static day(now: Date): string {
    const p = vnParts(now);
    return `${p.y}-${p.m}-${p.d}`;
  }

  may(threadId: string, now: Date, s: Pick<ChatSettings, "cooldownSeconds" | "dailyPerThread">): boolean {
    const r = this.byThread.get(threadId);
    if (!r) return s.dailyPerThread > 0;
    if (now.getTime() - r.last < s.cooldownSeconds * 1000) return false;
    return r.day !== ChatLimiter.day(now) ? s.dailyPerThread > 0 : r.count < s.dailyPerThread;
  }

  note(threadId: string, now: Date): void {
    const day = ChatLimiter.day(now);
    const r = this.byThread.get(threadId);
    this.byThread.set(threadId, { last: now.getTime(), day, count: r && r.day === day ? r.count + 1 : 1 });
  }
}

/** What becomes of a reply the writer produced. */
export type ChatDraft = { kind: "reply"; text: string } | { kind: "check" } | { kind: "silent"; why: string };

/** Words that would make Vinh look like a bot, or deny being one: such a reply is never sent. */
const SELF_REVEAL = /\b(bot|chatbot|robot|tri tue nhan tao|tro ly ao|tu dong|mo hinh ngon ngu|language model|artificial intelligence|automated|nguoi that|real person|human)\b/u;
/** Facts and promises the reply must not contain: any number, or words about money, schedules, grades and commitments. */
const FACTS = /\d|\b(hoc phi|hoan tien|diem so|diem cua|lich hoc|doi lich|nghi hoc|bu buoi|hua|cam ket|dam bao|chac chan se|refund|fee|fees|tuition|price|grade|grades|schedule|promise|guarantee)\b/u;
const EMOJI = /\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*/gu;

/**
 * The code half of the chat rules, applied to whatever the writer returned: "CHECK" (or anything with a fact or a
 * promise) becomes the "I'll check" answer; a hint of being a bot, or an empty reply, becomes silence; emoji are cut to
 * one (none for parents); the text is cut to two sentences and `maxChars` at a sentence end, or not sent.
 */
export function screenChatReply(raw: string, o: { audience: ToneAudience; maxChars: number }): ChatDraft {
  let text = raw.normalize("NFC").trim().replace(/^["'“”‘’«»]+|["'“”‘’«»]+$/gu, "").trim();
  if (/^check\W*$/iu.test(text)) return { kind: "check" };
  if (text === "") return { kind: "silent", why: "empty" };
  const folded = foldVi(text);
  if (SELF_REVEAL.test(folded)) return { kind: "silent", why: "self-reveal" };
  if (FACTS.test(folded)) return { kind: "check" };
  let seen = 0;
  text = text.replace(EMOJI, (m) => (o.audience !== "parent" && seen++ === 0 ? m : "")).replace(/[ \t]{2,}/gu, " ").trim();
  const sentences = text.match(/[^.!?…]+(?:[.!?…]+|$)\s*/gu) ?? [text];
  text = sentences.slice(0, 2).join("").trim();
  if (text.length > o.maxChars) {
    const first = (sentences[0] ?? "").trim();
    if (first === "" || first.length > o.maxChars) return { kind: "silent", why: "too long" };
    text = first;
  }
  return text === "" ? { kind: "silent", why: "empty" } : { kind: "reply", text };
}

export type ChatRequest = {
  /** The message said to Vinh, as typed. */
  text: string;
  audience: ToneAudience;
  /** `toneFor(audience, persona, reader)`: how to sound and the forms of address. */
  tone: string;
  persona: string;
  lang: "vi" | "en";
  /** At most three earlier lines of this conversation (messages to Vinh and his replies), text only. */
  history: ChatLine[];
  maxChars: number;
};

export type ChatWriterDeps = {
  ai: Pick<AiClient, "write">;
  clock: Pick<Clock, "now" | "setTimer">;
  log: Pick<Logger, "info" | "warn">;
  timeoutMs: () => number;
};

/** The context the writer gets besides its prompt file. No names, no ids: the audience, the tone and the lines. */
export function chatContext(r: Omit<ChatRequest, "text" | "maxChars">): string {
  const who = { staff: "a colleague (staff or management)", parent: "a parent", student: "a student" }[r.audience];
  const lines = r.history.map((l) => `${l.from === "me" ? r.persona : "Them"}: ${l.text}`);
  return [
    `Conversation with ${r.persona} (reply as ${r.persona})`,
    `Reader: ${who}`,
    `Language: ${r.lang}`,
    `Tone: ${r.tone}`,
    lines.length > 0 ? `Earlier lines:\n${lines.join("\n")}` : "Earlier lines: none",
  ].join("\n");
}

class ChatTimeoutError extends Error {
  constructor() {
    super("chat reply timed out");
    this.name = "ChatTimeoutError";
  }
}

/** Writes Vinh's reply through the writer tier. Never throws: an AI that is down, slow or over budget means silence. */
export class ChatWriter {
  constructor(private readonly d: ChatWriterDeps) {}

  async write(r: ChatRequest): Promise<ChatDraft> {
    let cancel: (() => void) | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        cancel = this.d.clock.setTimer(new Date(this.d.clock.now().getTime() + this.d.timeoutMs()), () => reject(new ChatTimeoutError()));
      });
      const call = this.d.ai.write({ text: r.text, system: chatContext(r) }, { tier: "writer", feature: CHAT_FEATURE, prompt: CHAT_PROMPT });
      call.catch(() => undefined);
      const raw = await Promise.race([call, timeout]);
      return screenChatReply(raw, { audience: r.audience, maxChars: r.maxChars });
    } catch (err) {
      const name = err instanceof Error ? err.name : "Error";
      const expected = name === "AiUnavailableError" || name === "AiBudgetError";
      (expected ? this.d.log.info : this.d.log.warn).call(this.d.log, { err: name }, "chat reply: AI not used, silence");
      return { kind: "silent", why: name };
    } finally {
      cancel?.();
    }
  }
}
