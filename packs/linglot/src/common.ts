import type { FeatureCtx, Requester } from "@linglot/core";
import type { LinglotServices } from "./services.js";

/** Small things nearly every feature needs. */

export type Ctx = FeatureCtx<LinglotServices>;

export const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** A name as one short line: whatever somebody typed into it, it stays one entry of a list. */
export const oneLine = (s: string, max = 80): string => s.replace(/[\p{Cc}\s]+/gu, " ").trim().slice(0, max);

/** The feature context of an action's run. */
export function needCtx(c: { feature?: unknown }): Ctx {
  if (!c.feature) throw new Error("The action ran without its feature context");
  return c.feature as Ctx;
}

/** Who did it: the person's Zalo id, else the kind of caller. */
export const byOf = (r: Requester | { requester: Requester }): string => {
  const who = "requester" in r ? r.requester : r;
  return who.kind === "person" ? who.zaloId : who.kind;
};

/** The given name of a full Vietnamese name: the last word ("Lê An" → "An"). */
export const givenName = (full: string): string => full.trim().split(/\s+/u).at(-1) ?? full;
