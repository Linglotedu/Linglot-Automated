import type { z } from "zod";

/** `fast`: small questions in words; `writer`: the conversation, also about a picture; `look`: a picture anybody reads at a glance; `vision`: handwriting, and whatever is marked by it. */
export type Tier = "fast" | "writer" | "look" | "vision";

export type AiInput = { text?: string; images?: string[]; system?: string };

export type AiCallOpts = {
  tier: Tier;
  feature: string;
  prompt: string;
  essential?: boolean;
  /** Work nobody waits for: refused once half of the day cap is spent, so that it never leaves people without an answer. */
  background?: boolean;
  /** Where an answer stands on the picture counts here: the models asked only for some questions are worse at that, and are passed over. */
  exactPlaces?: boolean;
  /** Instead of the settings `ai.maxTokens` and `ai.timeoutMs`: more for whole pages, less for a small check. The time counts for each provider asked. */
  maxTokens?: number;
  timeoutMs?: number;
  /** How hard the model thinks before it answers ("none" skips reasoning; "medium" for hard tasks like solving exercises). */
  effort?: "none" | "low" | "medium" | "high";
};

/** A tool the model may call by itself; `parameters` is a JSON schema of its arguments. */
export type AiTool = { name: string; description: string; parameters: Record<string, unknown> };
export type AiToolCall = { id: string; name: string; args: Record<string, unknown> };
/**
 * What happened since the first message: what the model asked for, then what came back. `raw` is the provider's own message,
 * given back unchanged to any model of the same `api` (Gemini refuses a call whose signature is missing).
 */
export type AiStep = { kind: "asked"; text: string; calls: AiToolCall[]; raw?: { api: string; message: unknown } } | { kind: "results"; results: { id: string; name: string; text: string }[] } | { kind: "note"; text: string };
export type AiAnswer = { text: string; calls: AiToolCall[]; raw?: { api: string; message: unknown } };

/**
 * Nobody could be asked at all: the money is spent, the account or the service refuses every call, or it cannot be reached. That says nothing
 * about what was asked, so work waits until the AI is back and no try is counted against it.
 */
export const aiIsAway = (err: unknown): boolean => err instanceof Error && (err.name === "AiBudgetError" || (err as { away?: unknown }).away === true);

/** What AI cost this Vietnam month and day (USD), from the cost ledger. */
export type AiSpend = {
  monthUsd: number;
  /** The month cap (`ai.monthlyUsd`). */
  capUsd: number;
  /** This month's spending per feature; a feature with no call this month is absent. */
  byFeature: Record<string, number>;
  dayUsd: number;
};

export interface AiClient {
  extract<T>(schema: z.ZodType<T>, input: AiInput, o: AiCallOpts): Promise<T>;
  write(input: AiInput, o: AiCallOpts): Promise<string>;
  classify<K extends string>(options: K[], input: AiInput, o: AiCallOpts): Promise<{ choice: K; confidence: number }>;
  /** One step of an agent: it answers in plain text, calls tools, or both. The caller runs the tools and asks again. `mustCall`: words alone will not do, it has to call one. */
  converse(input: AiInput & { tools: AiTool[]; steps: readonly AiStep[]; mustCall?: boolean }, o: AiCallOpts): Promise<AiAnswer>;
  /** Read-only: the spending so far against the caps. Never calls a provider. */
  spend(): AiSpend;
}
