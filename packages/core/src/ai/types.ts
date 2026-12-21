import type { z } from "zod";

export type Tier = "fast" | "vision" | "writer";

export type AiInput = { text?: string; images?: string[]; system?: string };

export type AiCallOpts = {
  tier: Tier;
  feature: string;
  prompt: string;
  essential?: boolean;
  /** For a call that needs a longer answer or more time than the settings `ai.maxTokens` and `ai.timeoutMs` give (reading or solving whole pages). */
  maxTokens?: number;
  timeoutMs?: number;
  /** How hard the model thinks before it answers, where the default ("low") is too hasty: solving an exercise, judging an answer. */
  effort?: "low" | "medium" | "high";
};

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
  /** Read-only: the spending so far against the caps. Never calls a provider. */
  spend(): AiSpend;
}
