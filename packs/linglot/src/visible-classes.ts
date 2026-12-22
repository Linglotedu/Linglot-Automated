import type { FeatureCtx, Requester } from "@linglot/core";
import { isPossibleClass } from "./domain/classes.js";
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
 * management and chuyên môn, else the classes they are GV or TA of (the class record, its confirmed teacher group, or a
 * class-scoped role, even of a class nobody has set up yet).
 */
export function visibleClasses(ctx: FeatureCtx<LinglotServices>, r: Requester): string[] {
  const all = ctx.pack.classes.list({ status: "active" });
  if (seesAllClasses(ctx, r)) return all.map((c) => c.id);
  if (r.kind !== "person") return [];
  const mine = all.filter((c) => c.gvId === r.zaloId || c.ta === r.zaloId || ctx.directory.hasRole(r.zaloId, "gv", c.id) || ctx.directory.hasRole(r.zaloId, "ta", c.id) || ctx.pack.people.inTeacherGroup(r.zaloId, c.id)).map((c) => c.id);
  const granted = ctx.directory.rolesOf(r.zaloId).flatMap((x) => ((x.role === "gv" || x.role === "ta") && x.classId !== undefined && isPossibleClass(x.classId) && !ctx.pack.classes.get(x.classId) ? [x.classId] : []));
  return [...new Set([...mine, ...granted])];
}

/** May the person see this class: the management and chuyên môn every class, set up or not, a GV or TA their own. */
export const maySeeClass = (ctx: FeatureCtx<LinglotServices>, r: Requester, classId: string): boolean => seesAllClasses(ctx, r) || visibleClasses(ctx, r).includes(classId);
