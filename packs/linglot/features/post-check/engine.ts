import type { FeatureCtx, FeatureDb, GroupRecord, Mode } from "@linglot/core";
import { StepLedger } from "../../src/domain/steps.js";
import { recognizeGroup } from "../../src/recognition.js";
import type { LinglotServices } from "../../src/services.js";
import type { PostCheckSettings } from "./settings.js";

export type Ctx = FeatureCtx<LinglotServices>;

export const FEATURE_ID = "post-check";

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
/** A post that could not be read, or a group whose history was refused, is tried so many times in all. */
export const TRIES = 3;

export const modeOf = (ctx: Ctx): Mode => ctx.pack.modeOf(FEATURE_ID);
export const settingsOf = (ctx: Ctx): PostCheckSettings => ctx.settings.get<PostCheckSettings>();

/** One ledger per database handle, so the steps this run of the bot claimed are known to it until they finish. */
const ledgers = new WeakMap<FeatureDb, StepLedger>();
export function ledgerOf(ctx: Ctx): StepLedger {
  let l = ledgers.get(ctx.db);
  if (!l) {
    l = new StepLedger(ctx.db, "f_post_check_steps", { clock: ctx.clock, log: ctx.log });
    ledgers.set(ctx.db, l);
  }
  return l;
}

/** The groups in which a class's staff post for the whole class: its main group, or the group of a 1-1 course. */
export const isWatched = (g: GroupRecord | null): g is GroupRecord => g?.active === true && (g.kind === "main" || g.kind === "one_to_one");
/** The same of a row `g` of `dir_groups`. */
export const IS_WATCHED = "g.active = 1 AND g.kind IN ('main', 'one_to_one')";

/** A row of the table: a class, or the learner of a 1-1 course. `classId`: its class, when it is on record. */
export type Watched = { label: string; oneToOne: boolean; groupIds: string[]; classId?: string };

/**
 * Every class he sees a group of, whether he works for it or not, in the order of the management's own list: level and number, the
 * 1-1 courses last. A class on record that is paused or over has no row.
 */
export function watched(ctx: Ctx): Watched[] {
  const rows = new Map<string, Watched>();
  for (const g of ctx.directory.activeGroups().filter(isWatched)) {
    const oneToOne = g.kind === "one_to_one";
    // The learner of a 1-1 course may be in a class as well, and the group then carries that class.
    const known = g.classId === undefined ? undefined : ctx.pack.classes.get(g.classId);
    const own = known?.kind === (oneToOne ? "one_to_one" : "group") ? known : undefined;
    if (own !== undefined && own.status !== "active") continue;
    const label = own?.id ?? (oneToOne ? recognizeGroup(g.name, { control: [], test: [], staff: [] }).learnerName : g.classId) ?? g.name;
    const row = rows.get(label);
    if (row) row.groupIds.push(g.zaloId);
    else rows.set(label, { label, oneToOne, groupIds: [g.zaloId], ...(own === undefined ? {} : { classId: own.id }) });
  }
  return [...rows.values()].sort((a, b) => Number(a.oneToOne) - Number(b.oneToOne) || a.label.localeCompare(b.label, "vi", { numeric: true }));
}
