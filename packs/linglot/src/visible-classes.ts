import type { FeatureCtx, Requester } from "@linglot/core";
import type { LinglotServices } from "./services.js";

/** Roles that see every class (the management, the admins, chuyên môn). */
const OVERSEERS = new Set(["admin", "bql", "chuyen_mon"]);

/** True when the person may see every class: the management, chuyên môn, or the admin page. */
export function seesAllClasses(ctx: FeatureCtx<LinglotServices>, r: Requester): boolean {
  if (r.kind === "admin-page") return true;
  if (r.kind !== "person") return false;
  return ctx.directory.rolesOf(r.zaloId).some((x) => OVERSEERS.has(x.role));
}

/**
 * The active classes a person may see when they ask without naming a class ("lớp chị có bạn nào…"): every class for the
 * management and chuyên môn, else the classes they are GV or TA of (the class record, or a class-scoped role).
 */
export function visibleClasses(ctx: FeatureCtx<LinglotServices>, r: Requester): string[] {
  const all = ctx.pack.classes.list({ status: "active" });
  if (seesAllClasses(ctx, r)) return all.map((c) => c.id);
  if (r.kind !== "person") return [];
  return all.filter((c) => c.gvId === r.zaloId || c.ta === r.zaloId || ctx.directory.hasRole(r.zaloId, "gv", c.id) || ctx.directory.hasRole(r.zaloId, "ta", c.id)).map((c) => c.id);
}
