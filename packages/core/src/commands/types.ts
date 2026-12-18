export type Mode = "off" | "shadow" | "confirm" | "auto";
export const MODE_ORDER: readonly Mode[] = ["off", "shadow", "confirm", "auto"];

/** Who asks for an action. The admin page counts as `admin`: only someone at the machine with the token reaches it. */
export type Requester =
  | { kind: "scheduler" }
  | { kind: "person"; zaloId: string; threadId: string }
  | { kind: "admin-page" };

/** Who may approve a confirm-mode action. */
export type ApproverSpec = {
  zaloIds?: string[];
  role?: string;
  /** Approver must hold `role` for the action's class (`scope(args)`). */
  ownClass?: boolean;
  /** Filled in by the bus from `scope(args)` when `ownClass` is set. */
  classId?: string;
  threadId?: string;
};

export type PermissionRule = "scheduler" | "everyone" | `role:${string}` | `role:${string}(own-class)`;

export type ActionResult = { messageVi?: string; data?: unknown };

export type ActionSummary = { id: string; feature: string; descriptionVi?: string; hidden?: boolean };

export function actorOf(r: Requester): string {
  return r.kind === "person" ? `person:${r.zaloId}` : r.kind;
}
