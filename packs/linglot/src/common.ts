import type { Bi, FeatureCtx, QaSettings, Requester } from "@linglot/core";
import type { LinglotServices } from "./services.js";

/** Small things nearly every feature needs. */

export type Ctx = FeatureCtx<LinglotServices>;

export const msgOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** A name as one short line: whatever somebody typed into it, it stays one entry of a list. */
export const oneLine = (s: string, max = 80): string => s.replace(/[\p{Cc}\s]+/gu, " ").trim().slice(0, max);

/** A name or a word at the start of a sentence: "cô Hiền" → "Cô Hiền". */
export const capital = (s: string): string => s.charAt(0).toLocaleUpperCase("vi") + s.slice(1);

/** "Workbook, vở ghi và TAK12" / "Workbook, the notebook and TAK12". */
export function listBi(items: readonly Bi[]): Bi {
  const last = items.at(-1) ?? { vi: "", en: "" };
  if (items.length < 2) return last;
  const head = (lang: "vi" | "en"): string => items.slice(0, -1).map((x) => x[lang]).join(", ");
  return { vi: `${head("vi")} và ${last.vi}`, en: `${head("en")} and ${last.en}` };
}

/** The feature context of an action's run. */
export function needCtx(c: { feature?: unknown }): Ctx {
  if (!c.feature) throw new Error("The action ran without its feature context");
  return c.feature as Ctx;
}

/** Whether he answers this class's families in their own groups; else he only sends and likes there (`qa.answers` off), and the teachers do the talking. */
export function talksWithFamilies(s: Pick<LinglotServices, "settings">, classId: string): boolean {
  try {
    return s.settings.effective<QaSettings>("qa", classId).answers;
  } catch {
    // The qa scope is the core's; without it he talks.
    return true;
  }
}

/** Who did it: the person's Zalo id, else the kind of caller. */
export const byOf = (r: Requester | { requester: Requester }): string => {
  const who = "requester" in r ? r.requester : r;
  return who.kind === "person" ? who.zaloId : who.kind;
};

/** Families read along here, or he only reads: nothing about what he sends is said in these. */
const NOT_THERE = new Set(["main", "private", "one_to_one", "staff"]);

/** Where somebody who asked for something to be sent hears what became of it: where they asked, or else alone. */
export function answersIn(ctx: Ctx, by: { zaloId: string; threadId: string }): string {
  const place = ctx.directory.group(by.threadId);
  return place === null || NOT_THERE.has(place.kind) ? by.zaloId : by.threadId;
}

/** The given name of a full Vietnamese name: the last word ("Lê An" → "An"). */
export const givenName = (full: string): string => full.trim().split(/\s+/u).at(-1) ?? full;
