import type { Directory } from "../directory/directory.js";
import type { PermissionRule, Requester } from "./types.js";

/** True when any rule lets `who` act. `classId` is the action's scope for `(own-class)` rules; without one such a rule never matches. */
export function isPermitted(
  rules: PermissionRule[],
  who: Requester,
  classId: string | undefined,
  directory: Pick<Directory, "hasRole">,
): boolean {
  return rules.some((rule) => {
    if (rule === "scheduler") return who.kind === "scheduler";
    const m = /^role:([^()]+?)(\(own-class\))?$/.exec(rule);
    if (!m) return false;
    const role = m[1] as string;
    const ownClass = m[2] !== undefined;
    if (who.kind === "admin-page") return role === "admin";
    if (who.kind !== "person") return false;
    if (!ownClass) return directory.hasRole(who.zaloId, role);
    return classId !== undefined && directory.hasRole(who.zaloId, role, classId);
  });
}
