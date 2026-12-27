import { describe, expect, it } from "vitest";
import type { Tier } from "@linglot/core";
import { AI_SETTINGS_DEFAULTS, aiSettingsSchema } from "./settings.js";
import { providersForTier } from "./tiers.js";

describe("default AI providers", () => {
  const { providers } = AI_SETTINGS_DEFAULTS;
  /** What stands behind a level once the two accounts have their keys. */
  const doors = (tier: Tier) => providersForTier(providers, tier).filter((p) => ["AI_OPENROUTER_KEY", "AI_GEMINI_KEY"].includes(p.keyName));

  it("puts three doors behind the talk and the simple pictures, the last one with an account of its own", () => {
    expect(aiSettingsSchema.parse(AI_SETTINGS_DEFAULTS)).toEqual(AI_SETTINGS_DEFAULTS);
    for (const tier of ["fast", "writer", "look"] as const) expect(doors(tier).map((p) => p.keyName), tier).toEqual(["AI_OPENROUTER_KEY", "AI_OPENROUTER_KEY", "AI_GEMINI_KEY"]);
    expect(new Set(providers.map((p) => p.name)).size).toBe(providers.length);
  });

  it("leaves a child's handwriting to the one model that marked it right, whatever other key is stored", () => {
    expect(providersForTier(providers, "vision").map((p) => p.name)).toEqual(["mistral"]);
  });

  it("asks no dear model, and a host that keeps what it is sent only where that is cheaper", () => {
    for (const p of providers) expect(p.price?.outputPerM ?? 0, p.name).toBeLessThanOrEqual(2.5);
    for (const p of providers.filter((x) => x.keyName === "AI_OPENROUTER_KEY")) {
      expect(p.extra.provider, p.name).toEqual({ ...(p.name === "mistral" ? {} : { zdr: true, data_collection: "deny" }), require_parameters: true, sort: "price" });
      expect(p.model, p.name).toMatch(/-20\d{6}$/u);
    }
  });
});
