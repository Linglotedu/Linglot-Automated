import { randomUUID } from "node:crypto";
import { AuditLog } from "@linglot/core";
import type { PageCtx } from "./ctx.js";

/** The audit action of every setting change made on the admin page (who, when, old → new; `new: null` is a reset). */
export const SETTINGS_AUDIT_ACTION = "settings.change";

export function auditSettingChange(ctx: PageCtx, scope: string, path: string, old: unknown, next: unknown): void {
  new AuditLog(ctx.deps.bot.services.db).write({
    id: randomUUID(), at: ctx.clock.now(), correlationId: randomUUID(), actor: "admin-page", action: SETTINGS_AUDIT_ACTION,
    args: { scope, path, old: old ?? null, new: next }, status: "done", reason: "Bảng điều khiển",
  });
}
