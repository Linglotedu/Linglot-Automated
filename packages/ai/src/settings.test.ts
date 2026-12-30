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
    expect(doors("fast").map((p) => p.name)).toEqual(["particle", "deepseek", "luna", "gemini"]);
    expect(doors("look").map((p) => p.name)).toEqual(["particle", "qwen", "haiku", "gemini"]);
    for (const tier of ["fast", "writer", "look"] as const) expect(doors(tier).map((p) => p.keyName).indexOf("AI_GEMINI_KEY"), tier).toBe(doors(tier).length - 1);
    expect(new Set(providers.map((p) => p.name)).size).toBe(providers.length);
  });

  it("leaves a child's handwriting to the model that marked it right, with one behind it that reads it too, whatever other key is stored", () => {
    expect(providersForTier(providers, "vision").map((p) => p.name)).toEqual(["particle", "helium", "hydrogen", "deepseek-close", "mistral", "muse"]);
    // The free one only for the closer look, which says itself where it may.
    const before = (prompt: string): string[] => providersForTier(providers, "vision").filter((p) => p.only?.includes(prompt)).map((p) => p.name);
    expect(before("answers-again")).toEqual(["particle", "deepseek-close"]);
    expect(before("answers-extract")).toEqual(["helium", "hydrogen"]);
  });

  it("asks the free one first, never without a paid one behind it, and lets it think for nobody", () => {
    const free = providers.filter((p) => p.free !== undefined);
    expect(free.map((p) => p.name)).toEqual(["particle", "helium", "hydrogen"]);
    for (const p of free) {
      expect(p.price).toEqual({ inputPerM: 0, outputPerM: 0 });
      expect(p.only?.length).toBeGreaterThan(0);
      for (const tier of p.tiers) expect(doors(tier).filter((x) => x.free === undefined).length, tier).toBeGreaterThan(0);
      // Google counts 5 a minute and 20 a day for each model, and has a key of its own: the project with money is never asked for nothing.
      if (p.keyName !== "AI_OPENROUTER_KEY") {
        expect([p.keyName, p.free?.perModel, p.free?.perMinute, p.free?.perDay]).toEqual(["AI_GEMINI_FREE_KEY", true, 4, 18]);
        continue;
      }
      expect(p.model).toMatch(/:free$/u);
      expect(p.extra).toEqual({ provider: { require_parameters: true }, reasoning: { enabled: false } });
      // The account's own limits are 20 and 1,000, and other programs may ask on it as well.
      expect([p.free?.perMinute, p.free?.perDay]).toEqual([16, 900]);
    }
  });

  it("asks no dear model, and a host that keeps what it is sent only by its name", () => {
    const named: Record<string, string[]> = { mistral: ["mistral/contributor", "mistral/zdr"], muse: ["meta", "azure"] };
    const first: Record<string, string[]> = { deepseek: ["modelrun/fp4"], "deepseek-close": ["modelrun/fp4"] };
    for (const p of providers) expect(p.price?.outputPerM ?? 0, p.name).toBeLessThanOrEqual(2.5);
    for (const p of providers.filter((x) => x.keyName === "AI_OPENROUTER_KEY" && x.free === undefined)) {
      expect(p.extra.provider, p.name).toEqual({ ...(named[p.name] ? { order: named[p.name], allow_fallbacks: false } : { zdr: true, data_collection: "deny", sort: "price", ...(first[p.name] ? { order: first[p.name] } : {}) }), require_parameters: true });
      expect(p.model, p.name).toMatch(/-20\d{6}$/u);
    }
  });
});
