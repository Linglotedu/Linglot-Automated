import type { Directory } from "../directory/directory.js";
import type { PermissionRule, Requester } from "./types.js";

/**
 * True when any rule lets `who` act. `classId` is the action's scope for `(own-class)` rules; without one such a rule never matches.
 * A plain `role:x` rule matches the role held anywhere: globally or for any class (a GV's role always names a class).
 * The admin page and anyone with the global role `admin` pass every role rule (own-class ones included).
 */
export function isPermitted(
  rules: PermissionRule[],
  who: Requester,
  classId: string | undefined,
  directory: Pick<Directory, "hasRole" | "rolesOf">,
): boolean {
  return rules.some((rule) => {
    if (rule === "scheduler") return who.kind === "scheduler";
    if (rule === "everyone") return who.kind === "person";
    const m = /^role:([^()]+?)(\(own-class\))?$/.exec(rule);
    if (!m) return false;
    const role = m[1] as string;
    const ownClass = m[2] !== undefined;
    if (who.kind === "admin-page") return true;
    if (who.kind !== "person") return false;
    if (directory.hasRole(who.zaloId, "admin")) return true;
    if (!ownClass) return directory.rolesOf(who.zaloId).some((r) => r.role === role);
    return classId !== undefined && directory.hasRole(who.zaloId, role, classId);
  });
}

/** Could `who` pass these rules for some class? Used to list the actions a person may try. */
export function mayAttempt(rules: PermissionRule[], who: Requester, directory: Pick<Directory, "hasRole" | "rolesOf">): boolean {
  return rules.some((rule) => {
    if (rule === "scheduler") return who.kind === "scheduler";
    if (rule === "everyone") return who.kind === "person";
    const m = /^role:([^()]+?)(\(own-class\))?$/.exec(rule);
    if (!m) return false;
    if (who.kind === "admin-page") return true;
    if (who.kind !== "person") return false;
    const role = m[1] as string;
    return directory.rolesOf(who.zaloId).some((r) => (r.role === role || (r.role === "admin" && r.classId === undefined)));
  });
}
