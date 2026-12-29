import { describe, expect, it } from "vitest";
import type { Tier } from "@linglot/core";
import { AI_SETTINGS_DEFAULTS, aiSettingsSchema } from "./settings.js";
import { providersForTier } from "./tiers.js";

describe("default AI providers", () => {
  const { providers } = AI_SETTINGS_DEFAULTS;
  /** What stands behind a level once the two accounts have their keys. */
  const doors = (tier: Tier) => providersForTier(providers, tier).filter((p) => ["AI_OPENROUTER_KEY", "AI_GEMINI_KEY"].includes(p.keyName));

  it("puts more than one door behind the talk, the small checks and the simple pictures, the last one with an account of its own", () => {
    expect(aiSettingsSchema.parse(AI_SETTINGS_DEFAULTS)).toEqual(AI_SETTINGS_DEFAULTS);
    expect(doors("writer").map((p) => p.name)).toEqual(["muse", "deepseek", "luna", "gemini"]);
    expect(doors("fast").map((p) => p.name)).toEqual(["deepseek", "luna", "gemini"]);
    expect(doors("look").map((p) => p.name)).toEqual(["qwen", "haiku", "gemini"]);
    for (const tier of ["fast", "writer", "look"] as const) expect(doors(tier).map((p) => p.keyName).indexOf("AI_GEMINI_KEY"), tier).toBe(doors(tier).length - 1);
    expect(new Set(providers.map((p) => p.name)).size).toBe(providers.length);
  });

  it("leaves a child's handwriting to the model that marked it right, with one behind it that reads it too, whatever other key is stored", () => {
    expect(providersForTier(providers, "vision").map((p) => p.name)).toEqual(["mistral", "muse"]);
  });

  it("asks no dear model, and a host that keeps what it is sent only by its name", () => {
    const named: Record<string, string[]> = { mistral: ["mistral/contributor", "mistral/zdr"], muse: ["meta", "azure"] };
    const first: Record<string, string[]> = { deepseek: ["modelrun/fp4"] };
    for (const p of providers) expect(p.price?.outputPerM ?? 0, p.name).toBeLessThanOrEqual(2.5);
    for (const p of providers.filter((x) => x.keyName === "AI_OPENROUTER_KEY")) {
      expect(p.extra.provider, p.name).toEqual({ ...(named[p.name] ? { order: named[p.name], allow_fallbacks: false } : { zdr: true, data_collection: "deny", sort: "price", ...(first[p.name] ? { order: first[p.name] } : {}) }), require_parameters: true });
      expect(p.model, p.name).toMatch(/-20\d{6}$/u);
    }
  });
});
