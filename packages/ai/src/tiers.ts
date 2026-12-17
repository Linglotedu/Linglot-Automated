import type { Tier } from "@linglot/core";
import type { ProviderConfig } from "./settings.js";

export type ProviderState = "ready" | "disabled" | "no-key" | "no-model" | "breaker-open";

/** Providers that may serve `tier`, in configured order. Key and breaker checks happen later. */
export function providersForTier(providers: ProviderConfig[], tier: Tier): ProviderConfig[] {
  return providers.filter((p) => p.enabled && p.model !== "" && p.tiers.includes(tier));
}

export function providerState(p: ProviderConfig, hasKey: boolean, breakerOpen: boolean): ProviderState {
  if (!p.enabled) return "disabled";
  if (p.model === "") return "no-model";
  if (p.keyName !== "" && !hasKey) return "no-key";
  if (breakerOpen) return "breaker-open";
  return "ready";
}
