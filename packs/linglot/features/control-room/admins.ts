import { biText, vnParts, type Bi } from "@linglot/core";
import type { Ctx } from "./engine.js";

/** To whoever looks after him, from him: only they can help when something is wrong with his AI or his machine. Once a day per key. */
export function tellAdmins(ctx: Ctx, key: string, text: Bi, at = ctx.clock.now()): void {
  const { y, m, d } = vnParts(at);
  for (const id of ctx.pack.people.holders("admin", ""))
    ctx.send({ threadId: id, threadKind: "user", ...biText(text) }, { idempotencyKey: `${key}:${y}-${m}-${d}:${id}`, priority: 1, reader: { audience: "staff", zaloId: id } });
}

/** The warnings about the machine itself, and work of his that stands still until somebody helps. Every critical alert is told as well. */
const MACHINE_WARNINGS = /^(?:disk\.low$|backup\.|clock\.drift$|feature-failed:|job-paused:)/u;
/** Money, silence and a single model have their own words (observers.ts); while Zalo is down no message goes out, and one hours late is worse than none. */
const TOLD_ELSEWHERE = /^(?:ai-(?:unpaid|away|back|odd)|channel\.down)/u;

/** Looked at every minute: an hour covers a restart, and nothing of yesterday that is long put right is brought up again. */
const FRESH_MS = 3_600_000;

/**
 * Alerts about the machine, which would otherwise wait on the dashboard unseen. Read from the stored alerts, since those the core
 * raises about itself are not announced to features.
 */
export function tellMachineAlerts(ctx: Ctx): void {
  for (const a of ctx.pack.alerts.since(new Date(ctx.clock.now().getTime() - FRESH_MS))) {
    if ((a.level !== "critical" && !MACHINE_WARNINGS.test(a.key)) || TOLD_ELSEWHERE.test(a.key)) continue;
    tellAdmins(ctx, `machine:${a.key}`, { vi: `${a.titleVi} ạ. ${a.detailVi}`, en: `${a.titleEn}. ${a.detailEn}` }, a.at);
  }
}
