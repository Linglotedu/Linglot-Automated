import { z } from "zod";
import type { SettingsRegistry } from "@linglot/core";

/** https everywhere; plain http only for a model server on this PC. */
function isSafeBaseUrl(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === "https:" || (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1"));
  } catch {
    return false;
  }
}

const zTier = z.enum(["fast", "writer", "look", "vision"]);

const zProvider = z.object({
  name: z.string().min(1),
  enabled: z.boolean(),
  /** `openai` covers every OpenAI-style chat API (OpenRouter, Gemini, Ollama); `anthropic` is Anthropic's own. */
  type: z.enum(["openai", "anthropic"]),
  baseUrl: z.string().refine(isSafeBaseUrl, "must be https, or http only for localhost"),
  /** Empty means "not chosen yet": the provider is skipped. */
  model: z.string(),
  /** Secret name (for example `AI_GEMINI_KEY`); empty for a keyless local provider. */
  keyName: z.string(),
  /** Extra fields copied into every request body; `null` leaves out one that is always sent (some models take no `temperature`). */
  extra: z.record(z.string(), z.unknown()),
  tiers: z.array(zTier).min(1),
  /** USD per million tokens, for a provider that does not say itself what a call cost. Absent means `ai.defaultPrice` is used and `status()` says so. */
  price: z.object({ inputPerM: z.number().min(0), outputPerM: z.number().min(0) }).optional(),
  /**
   * It costs nothing and refuses many calls (429), which is no fault of its own. Standing before the paid one of its tier it is asked first, no oftener than its
   * account allows. `perModel`, as Google counts: each model by itself, in
   * a day that begins at midnight in California, and a call that failed is one of them, so none is asked twice. `timeoutMs`: how long it may take.
   */
  free: z.object({
    perMinute: z.number().int().min(1), perDay: z.number().int().min(1),
    perModel: z.boolean().optional(), timeoutMs: z.number().int().min(1000).optional(),
  }).optional(),
  /** The only questions (prompt ids) it is asked, before the model that answers all of its tier: those it did as well at on our own trials. */
  only: z.array(z.string()).min(1).optional(),
});

export const aiSettingsSchema = z.object({
  providers: z.array(zProvider),
  /** USD per million tokens, used for providers without their own `price`. */
  defaultPrice: z.object({ inputPerM: z.number().min(0), outputPerM: z.number().min(0) }),
  /** Largest image file (bytes) the gateway will read from disk. */
  maxImageBytes: z.number().int().min(1),
  /** Of each small question so many of the newest are kept as they were asked, to try another model on (`gateway.ts`, keepSample); 0: none. */
  samples: z.number().int().min(0).max(500),
  dailyUsd: z.number().positive(),
  monthlyUsd: z.number().positive(),
  /** A feature's own most per Vietnam month (USD), inside `monthlyUsd`; a feature not named has no share of its own. */
  featureMonthlyUsd: z.record(z.string().min(1), z.number().positive()),
  timeoutMs: z.number().int().min(1),
  maxTokens: z.number().int().min(1),
  temperature: z.number().min(0).max(2),
});

export type AiSettings = z.infer<typeof aiSettingsSchema>;
export type ProviderConfig = AiSettings["providers"][number];

type Model = Pick<ProviderConfig, "name" | "model" | "tiers" | "free" | "only"> & {
  price: [inputPerM: number, outputPerM: number];
  /** It goes to these hosts and no others, tried in this order: the cheap or the sound ones, which may keep what they are sent or learn from it. */
  hosts?: string[];
  /** Asked before the others that keep nothing: the one that never hung in our own trials. */
  first?: string[];
};

/**
 * One key for models of many makers: at the cheapest host that takes every field of the request. A host that keeps nothing of what it
 * is sent and learns nothing from it is asked for where that costs no more; a free model has no such host.
 */
const openRouter = ({ price: [inputPerM, outputPerM], hosts, first, ...model }: Model, extra: Record<string, unknown>): ProviderConfig => ({
  ...model, enabled: true, type: "openai", baseUrl: "https://openrouter.ai/api/v1", keyName: "AI_OPENROUTER_KEY",
  extra: { provider: { ...(hosts ? { order: hosts, allow_fallbacks: false } : model.free ? {} : { zdr: true, data_collection: "deny", sort: "price", ...(first ? { order: first } : {}) }), require_parameters: true }, ...extra }, price: { inputPerM, outputPerM },
});
const NO_THINKING = { reasoning: { effort: "none" } };
const GOOGLE = "https://generativelanguage.googleapis.com/v1beta/openai";

const googleFree = (name: string, model: string, timeoutMs: number): ProviderConfig => ({
  name, model, enabled: true, type: "openai", baseUrl: GOOGLE, keyName: "AI_GEMINI_FREE_KEY", extra: { reasoning_effort: "low" }, tiers: ["vision"],
  price: { inputPerM: 0, outputPerM: 0 }, free: { perMinute: 4, perDay: 18, perModel: true, timeoutMs }, only: ["answers-extract"],
});

export const AI_SETTINGS_DEFAULTS: AiSettings = {
  // Tried from the top, the cheapest model that did a job well on our own trials first; none of the dear ones is needed. Google's own door
  // stands last, for the day the first account is empty. The dated names are the versions that were tried: a newer one takes its own trial.
  // What was tried for what, and what it costs: docs/server.md, "Which model does what".
  providers: [
    // Free, and on real posts, homework pictures and handwriting (30/12) as good as the paid ones, tried without thinking first: whoever asks, it
    // does not think. Handwriting only from close up and where the book says on which line an answer stands: its own places are too rough.
    openRouter({ name: "particle", model: "particle-ai/particle-1:free", tiers: ["fast", "look", "vision"], price: [0, 0], free: { perMinute: 16, perDay: 900 }, only: ["post-kind", "submission-classify", "answers-again"] }, { reasoning: { enabled: false } }),
    // Google's free account, for the first look at a page: with Particle-1 behind them they left fewer of a child's mistakes unseen than Mistral (30/12).
    // 20 questions a day each, failed ones too, and by day an answer takes one to five minutes. Then Mistral.
    googleFree("helium", "gemini-helium", 180_000),
    googleFree("hydrogen", "gemini-4-hydrogen", 290_000),
    // Where Particle-1 refuses the closer look or its day is used up: as few wrong marks as Mistral, a quarter of the price (30/12). It does not think.
    openRouter({ name: "deepseek-close", model: "deepseek/deepseek-v4.1-flash-20261214", tiers: ["vision"], price: [0.035, 0.22], first: ["modelrun/fp4"], only: ["answers-again"] }, { reasoning: { enabled: false } }),
    // Of the paid ones it reads a child's handwriting best, on real pages too (30/12). It always thinks first; "low" is the least it knows.
    openRouter({ name: "mistral", model: "mistralai/mistral-5-flash-20261217", tiers: ["vision"], price: [0.084, 0.24], hosts: ["mistral/contributor", "mistral/zdr"] }, { reasoning: { effort: "low" }, temperature: null }),
    // It always thinks first, so it talks and leaves the small checks to the next one. Left out: Google's host, which breaks its tool calls.
    // With handwriting it only stands in: it reads well and is less sure of where on the page an answer stands.
    openRouter({ name: "muse", model: "meta/muse-ember-1.1-20261208", tiers: ["writer", "vision"], price: [0.07, 0.35], hosts: ["meta", "azure"] }, { reasoning: { effort: "low" } }),
    // On 47 real sentences of the staff (30/12) as good behind Muse as the version of September, at a quarter of its price.
    openRouter({ name: "deepseek", model: "deepseek/deepseek-v4.1-flash-20261214", tiers: ["fast", "writer"], price: [0.035, 0.22], first: ["modelrun/fp4"] }, NO_THINKING),
    openRouter({ name: "luna", model: "openai/gpt-6-luna-20260922", tiers: ["fast", "writer"], price: [0.1, 0.5] }, { ...NO_THINKING, temperature: null }),
    openRouter({ name: "qwen", model: "qwen/qwen4-35b-a3b-20261203", tiers: ["look"], price: [0.06, 0.36] }, NO_THINKING),
    openRouter({ name: "haiku", model: "anthropic/claude-haiku-5.5-20261007", tiers: ["look"], price: [0.1, 0.5] }, { ...NO_THINKING, temperature: null }),
    {
      // No thinking tokens unless a caller explicitly requests effort.
      name: "gemini", enabled: true, type: "openai", baseUrl: GOOGLE,
      model: "gemini-3.5-flash-lite", keyName: "AI_GEMINI_KEY", extra: { reasoning_effort: "none" }, tiers: ["fast", "writer", "look"],
      // The provider's price list, read on 21/12/2026.
      price: { inputPerM: 0.3, outputPerM: 2.5 },
    },
    {
      name: "claude", enabled: true, type: "anthropic", baseUrl: "https://api.anthropic.com",
      model: "claude-haiku-5-5", keyName: "AI_CLAUDE_KEY", extra: { temperature: null }, tiers: ["fast", "writer", "look"],
      price: { inputPerM: 0.1, outputPerM: 0.5 },
    },
    {
      name: "ollama", enabled: false, type: "openai", baseUrl: "http://localhost:11434/v1",
      model: "", keyName: "", extra: {}, tiers: ["fast"],
    },
  ],
  defaultPrice: { inputPerM: 1, outputPerM: 5 },
  maxImageBytes: 10_000_000,
  samples: 60,
  dailyUsd: 5,
  monthlyUsd: 30,
  // Grading reads photos with the vision tier; its share keeps US$10 a month for everything else (F-9).
  featureMonthlyUsd: { grading: 20 },
  timeoutMs: 30000,
  // Sensible default for replies and small extractions; long vision jobs pass their own maxTokens.
  maxTokens: 2048,
  temperature: 0.7,
};

export function registerAiSettings(registry: SettingsRegistry): void {
  registry.register("ai", aiSettingsSchema, AI_SETTINGS_DEFAULTS, {
    fields: {
      providers: { labelVi: "Nhà cung cấp AI (địa chỉ, mẫu, tên khoá)", labelEn: "AI providers (address, model, key name)", edit: "readonly" },
      dailyUsd: { labelVi: "Chi phí AI tối đa mỗi ngày (USD)", labelEn: "Most AI spending per day (USD)", edit: "readonly" },
      monthlyUsd: { labelVi: "Chi phí AI tối đa mỗi tháng (USD)", labelEn: "Most AI spending per month (USD)", edit: "readonly" },
      featureMonthlyUsd: { labelVi: "Chi phí AI tối đa mỗi tháng của từng tính năng (USD)", labelEn: "Most AI spending per month for each feature (USD)", edit: "readonly" },
    },
  });
}
