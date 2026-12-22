import type { FeatureCtx, Requester } from "@linglot/core";
import { levelOf } from "../../src/domain/classes.js";
import type { LinglotEvents } from "../../src/domain/events.js";
import type { LinglotServices } from "../../src/services.js";
import type { FamilyQaSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "family-qa";

// --- whose child -------------------------------------------------------------------------------------------------------------

/** A child of a confirmed family thread. */
export type Child = { studentId: string; classId: string; threadId: string };

/**
 * Where a family member asks, and about which child. The child always comes from the thread a person confirmed (M23), never
 * from the words: in a family's private or 1-1 group, its child. Nowhere else are families answered.
 */
export type Place = { kind: "family"; child: Child } | { kind: "other" };

export function placeOf(ctx: Ctx, r: Requester): Place {
  if (r.kind !== "person") return { kind: "other" };
  const c = ctx.pack.families.childOf(r.threadId);
  return c ? { kind: "family", child: { ...c, threadId: r.threadId } } : { kind: "other" };
}

/** What BQL set for the class's level (`family-qa.howto`); undefined when nothing is set. */
export function howtoOf(ctx: Ctx, classId: string): string | undefined {
  const level = ctx.pack.classes.get(classId)?.level ?? levelOf(classId);
  if (level === undefined) return undefined;
  const text = ctx.settings.get<FamilyQaSettings>(classId).howto[level].trim();
  return text === "" ? undefined : text;
}

// --- observer --------------------------------------------------------------------------------------------------------------

export function onStatsPosted(ctx: Ctx, e: LinglotEvents["stats.posted"]): void {
  ctx.db
    .prepare("INSERT INTO f_family_qa_stats_posted (class_id, iso_week, posted_by, posted_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .run(e.classId, e.isoWeek, e.by, new Date(e.at).toISOString());
}
