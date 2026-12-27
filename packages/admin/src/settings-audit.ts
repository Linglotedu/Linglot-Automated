import { randomUUID } from "node:crypto";
import { AuditLog, type Clock } from "@linglot/core";
import type { AdminDeps } from "./deps.js";
import type { PageCtx } from "./ctx.js";
import { SETTINGS } from "./strings.js";

/** The audit action of every setting change (who, when, old → new; `new: null` is a reset; a class in `classId`). */
export const SETTINGS_AUDIT_ACTION = "settings.change";

type Services = AdminDeps["bot"]["services"];

function write(services: Pick<Services, "db">, at: Date, actor: string, reason: string, args: { scope: string; path: string; classId?: string; old: unknown; new: unknown }): void {
  new AuditLog(services.db).write({
    id: randomUUID(), at, correlationId: randomUUID(), actor, action: SETTINGS_AUDIT_ACTION,
    args: { scope: args.scope, path: args.path, ...(args.classId ? { classId: args.classId } : {}), old: args.old ?? null, new: args.new }, status: "done", reason,
  });
}

export function auditSettingChange(ctx: PageCtx, scope: string, path: string, old: unknown, next: unknown): void {
  write(ctx.deps.bot.services, ctx.clock.now(), "admin-page", SETTINGS.byDashboard.vi, { scope, path, old, new: next });
}

/**
 * Stores one override (global, or of one class) for Tri's command line: checked by the setting's own schema, audited, the job
 * times recomputed. `text` is what was typed: taken as it is where the setting is a text (a Zalo id is not a number), read as JSON
 * elsewhere. Throws a `SettingsError` when the setting does not take it.
 */
export function storeOverride(services: Pick<Services, "db" | "settings" | "scheduler">, clock: Pick<Clock, "now">, o: { scope: string; path: string; classId: string; text: string; actor: string; reason: string }): { old: unknown; value: unknown } {
  const classId = o.classId === "" ? undefined : o.classId;
  const old = o.path.split(".").reduce<unknown>((v, k) => (v as Record<string, unknown> | null | undefined)?.[k], services.settings.effective(o.scope, classId));
  let value: unknown = o.text;
  if (typeof old !== "string") {
    try {
      value = JSON.parse(o.text);
    } catch {
      // Not JSON: the schema refuses the text and says why.
    }
  }
  services.settings.setOverride(o.scope, o.path, value, o.actor, o.reason, classId);
  write(services, clock.now(), o.actor, o.reason, { scope: o.scope, path: o.path, ...(o.classId ? { classId: o.classId } : {}), old, new: value });
  services.scheduler.regenerate();
  return { old, value };
}

/**
 * Removes one stored override (global, or of one class), writes the audit row and recomputes the job times. The
 * caller decides who may (the page checks the field's edit class; the API is Tri's command line).
 */
export function resetOverride(services: Pick<Services, "db" | "settings" | "scheduler">, clock: Pick<Clock, "now">, o: { scope: string; path: string; classId: string; actor: string; reason: string }): { ok: true; old: unknown } | { ok: false } {
  const row = services.settings.overrides().find((x) => x.scope === o.scope && x.path === o.path && x.classId === o.classId);
  if (!row) return { ok: false };
  services.settings.clearOverride(o.scope, o.path, o.classId === "" ? undefined : o.classId);
  write(services, clock.now(), o.actor, o.reason, { scope: o.scope, path: o.path, ...(o.classId ? { classId: o.classId } : {}), old: row.value, new: null });
  services.scheduler.regenerate();
  return { ok: true, old: row.value };
}
