import { describe, expect, it } from "vitest";
import type { Tier } from "@linglot/core";
import { AI_SETTINGS_DEFAULTS, aiSettingsSchema } from "./settings.js";
import { providersForTier } from "./tiers.js";

describe("default AI providers", () => {
  const first = (tier: Tier) => providersForTier(AI_SETTINGS_DEFAULTS.providers, tier)[0];

  it("serves words with gemini (gemini-3.5-flash-lite) and pictures with gemini-vision (gemini-3.8-flash) on the same key", () => {
    expect(aiSettingsSchema.parse(AI_SETTINGS_DEFAULTS)).toEqual(AI_SETTINGS_DEFAULTS);
    expect(first("fast")).toMatchObject({ name: "gemini", model: "gemini-3.5-flash-lite", keyName: "AI_GEMINI_KEY" });
    expect(first("writer")).toMatchObject({ name: "gemini", model: "gemini-3.5-flash-lite" });
    expect(first("vision")).toMatchObject({ name: "gemini-vision", model: "gemini-3.8-flash", keyName: "AI_GEMINI_KEY", type: "openai" });
    expect(first("vision")?.baseUrl).toBe(AI_SETTINGS_DEFAULTS.providers.find((p) => p.name === "gemini")?.baseUrl);
    // The cheap model never reads a picture, not even when the good one is down.
    for (const tier of ["vision", "look"] as const) expect(providersForTier(AI_SETTINGS_DEFAULTS.providers, tier).map((p) => p.name)).toEqual(["gemini-vision", "claude"]);
    // A key saved for OpenRouter changes nothing by itself: its entries have no model yet.
    expect(AI_SETTINGS_DEFAULTS.providers.filter((p) => p.keyName === "AI_OPENROUTER_KEY").map((p) => [p.name, p.model])).toEqual([["openrouter", ""], ["openrouter-eyes", ""]]);
    expect(new Set(AI_SETTINGS_DEFAULTS.providers.map((p) => p.name)).size).toBe(AI_SETTINGS_DEFAULTS.providers.length);
  });
});
