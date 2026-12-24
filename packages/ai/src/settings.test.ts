import { describe, expect, it } from "vitest";
import { AI_SETTINGS_DEFAULTS, aiSettingsSchema } from "./settings.js";
import { providersForTier } from "./tiers.js";

describe("default AI providers", () => {
  const first = (tier: "fast" | "vision" | "writer") => providersForTier(AI_SETTINGS_DEFAULTS.providers, tier)[0];

  it("serves fast and writer with gemini (gemini-3.5-flash-lite) and vision with gemini-vision (gemini-3.8-flash) on the same key", () => {
    expect(aiSettingsSchema.parse(AI_SETTINGS_DEFAULTS)).toEqual(AI_SETTINGS_DEFAULTS);
    expect(first("fast")).toMatchObject({ name: "gemini", model: "gemini-3.5-flash-lite", keyName: "AI_GEMINI_KEY" });
    expect(first("writer")).toMatchObject({ name: "gemini", model: "gemini-3.5-flash-lite" });
    expect(first("vision")).toMatchObject({ name: "gemini-vision", model: "gemini-3.8-flash", keyName: "AI_GEMINI_KEY", type: "openai" });
    expect(first("vision")?.baseUrl).toBe(AI_SETTINGS_DEFAULTS.providers.find((p) => p.name === "gemini")?.baseUrl);
    // The cheap model never reads a picture, not even when the good one is down.
    expect(providersForTier(AI_SETTINGS_DEFAULTS.providers, "vision").map((p) => p.name)).toEqual(["gemini-vision", "claude"]);
    expect(new Set(AI_SETTINGS_DEFAULTS.providers.map((p) => p.name)).size).toBe(AI_SETTINGS_DEFAULTS.providers.length);
  });
});
