import type { Directory } from "../directory/directory.js";
import type { PermissionRule, Requester } from "./types.js";

/**
 * The role-grant scopes wider than one class that still cover it (the pack's levels: "B2" covers B2.2). A grant for
 * exactly the class, or a global grant, always covers it; this adds the rest. Default: none.
 */
export type ClassScopes = (classId: string) => readonly string[];

const RULE = /^role:([^()]+?)(\((?:own-class|any-class)\))?$/;

/**
 * True when any rule lets `who` act. `classId` is the action's scope (`def.scope`).
 * - `role:x`: the role held globally, or for the action's class (or a wider grant covering it, such as a level, through
 *   `scopes`). A class-scoped grant never passes an action without a class, nor one for another class.
 * - `role:x(own-class)`: the role held for exactly the action's class (or globally); without a class it never matches.
 * - `role:x(any-class)`: the role held anywhere, globally or for any class. Only for actions that are harmless to anyone
 *   holding the role somewhere (the guide, reads whose handler filters to the person's own classes).
 * The admin page and anyone with the global role `admin` pass every role rule.
 */
export function isPermitted(
  rules: PermissionRule[],
  who: Requester,
  classId: string | undefined,
  directory: Pick<Directory, "hasRole" | "rolesOf">,
  scopes?: ClassScopes,
): boolean {
  return rules.some((rule) => {
    if (rule === "scheduler") return who.kind === "scheduler";
    if (rule === "everyone") return who.kind === "person";
    const m = RULE.exec(rule);
    if (!m) return false;
    const role = m[1] as string;
    const form = m[2];
    if (who.kind === "admin-page") return true;
    if (who.kind !== "person") return false;
    if (directory.hasRole(who.zaloId, "admin")) return true;
    if (form === "(any-class)") return directory.rolesOf(who.zaloId).some((r) => r.role === role);
    if (form === "(own-class)") return classId !== undefined && directory.hasRole(who.zaloId, role, classId);
    if (directory.hasRole(who.zaloId, role)) return true; // a global grant
    if (classId === undefined) return false;
    const covering = new Set([classId, ...(scopes?.(classId) ?? [])]);
    return directory.rolesOf(who.zaloId).some((r) => r.role === role && r.classId !== undefined && covering.has(r.classId));
  });
}

/** Could `who` pass these rules for some class? Used to list the actions a person may try. */
export function mayAttempt(rules: PermissionRule[], who: Requester, directory: Pick<Directory, "hasRole" | "rolesOf">): boolean {
  return rules.some((rule) => {
    if (rule === "scheduler") return who.kind === "scheduler";
    if (rule === "everyone") return who.kind === "person";
    const m = RULE.exec(rule);
    if (!m) return false;
    if (who.kind === "admin-page") return true;
    if (who.kind !== "person") return false;
    const role = m[1] as string;
    return directory.rolesOf(who.zaloId).some((r) => (r.role === role || (r.role === "admin" && r.classId === undefined)));
  });
}
