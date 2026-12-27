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
  /** `openai` covers every OpenAI-style chat API (Gemini, Groq, OpenRouter, DeepSeek, Ollama); `anthropic` is Anthropic's own. */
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
});

export const aiSettingsSchema = z.object({
  providers: z.array(zProvider),
  /** USD per million tokens, used for providers without their own `price`. */
  defaultPrice: z.object({ inputPerM: z.number().min(0), outputPerM: z.number().min(0) }),
  /** Largest image file (bytes) the gateway will read from disk. */
  maxImageBytes: z.number().int().min(1),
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

/** One key for models of many makers. Only hosts that keep nothing of what they are sent and take every field of the request; of those the cheapest. */
const OPENROUTER = {
  enabled: true, type: "openai", baseUrl: "https://openrouter.ai/api/v1", keyName: "AI_OPENROUTER_KEY",
  extra: { provider: { zdr: true, data_collection: "deny", require_parameters: true, sort: "price" } },
} as const;

export const AI_SETTINGS_DEFAULTS: AiSettings = {
  providers: [
    {
      // The only one that looks at pictures: a child's handwriting is never left to a weaker reader. When it does not answer, the
      // reading waits. Low reasoning by default; hard tasks (solving) opt into medium.
      name: "gemini-vision", enabled: true, type: "openai", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      model: "gemini-3.8-flash", keyName: "AI_GEMINI_KEY", extra: { reasoning_effort: "low" }, tiers: ["vision", "look"],
      // The price from 01/01/2027 (half of it until then), so the budget never counts too little.
      price: { inputPerM: 1.5, outputPerM: 7.5 },
    },
    {
      // Fast/writer default: no thinking tokens unless a caller explicitly requests effort.
      name: "gemini", enabled: true, type: "openai", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      model: "gemini-3.5-flash-lite", keyName: "AI_GEMINI_KEY", extra: { reasoning_effort: "none" }, tiers: ["fast", "writer"],
      // The provider's price list, read on 21/12/2026.
      price: { inputPerM: 0.3, outputPerM: 2.5 },
    },
    {
      name: "groq", enabled: true, type: "openai", baseUrl: "https://api.groq.com/openai/v1",
      model: "openai/gpt-oss-20b", keyName: "AI_GROQ_KEY", extra: { reasoning_effort: "low" }, tiers: ["fast", "writer"],
    },
    // No model yet, so neither is asked: each gets one, and its place in this list, once it did as well as the ones above on our own trials.
    { ...OPENROUTER, name: "openrouter", model: "", tiers: ["fast", "writer", "look"] },
    { ...OPENROUTER, name: "openrouter-eyes", model: "", tiers: ["vision"] },
    {
      name: "deepseek", enabled: true, type: "openai", baseUrl: "https://api.deepseek.com",
      model: "deepseek-flash", keyName: "AI_DEEPSEEK_KEY", extra: { thinking: { type: "disabled" } }, tiers: ["fast", "writer"],
    },
    {
      name: "claude", enabled: true, type: "anthropic", baseUrl: "https://api.anthropic.com",
      model: "claude-haiku-5-5", keyName: "AI_CLAUDE_KEY", extra: { temperature: null }, tiers: ["fast", "writer", "look", "vision"],
      price: { inputPerM: 0.1, outputPerM: 0.5 },
    },
    {
      name: "ollama", enabled: false, type: "openai", baseUrl: "http://localhost:11434/v1",
      model: "", keyName: "", extra: {}, tiers: ["fast"],
    },
  ],
  defaultPrice: { inputPerM: 1, outputPerM: 5 },
  maxImageBytes: 10_000_000,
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
