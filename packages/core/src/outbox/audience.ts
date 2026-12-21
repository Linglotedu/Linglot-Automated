import type { ThreadKind } from "../channel/channel.js";
import type { Directory } from "../directory/directory.js";
import type { Audience } from "./limiter.js";

export type AudienceDeps = {
  directory: Pick<Directory, "group" | "rolesOf">;
  /** Roles that make a direct-message recipient staff (`outbox.staffRoles`). */
  staffRoles: () => string[];
  /** The pinned control and test groups: the only threads that count as "control". */
  pinned?: () => { controlGroupId?: string; testGroupId?: string };
};

/**
 * Who reads a thread, from the directory: the pinned control and test groups are "control", a confirmed staff or teacher
 * group and a DM to someone with a staff role are "staff", everything else is "family". `undefined` for a group the directory does
 * not know. A feature never chooses this.
 */
export function audienceOf(threadId: string, threadKind: ThreadKind, d: AudienceDeps): Audience | undefined {
  if (threadKind === "user") {
    const staffRoles = d.staffRoles();
    return d.directory.rolesOf(threadId).some((r) => staffRoles.includes(r.role)) ? "staff" : "family";
  }
  const group = d.directory.group(threadId);
  if (!group) return undefined;
  const pins = d.pinned?.() ?? {};
  if (threadId === pins.controlGroupId || threadId === pins.testGroupId) return "control";
  if ((group.kind === "staff" || group.kind === "teachers") && group.confirmed) return "staff";
  return "family";
}
