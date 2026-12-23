import type { ThreadKind } from "../channel/channel.js";
import type { Directory } from "../directory/directory.js";

/** The feature that passes finished attendance messages on to the centre-wide staff group, and the clearance only it gets. */
export const ZOOM_ATTENDANCE = "zoom-attendance";

/**
 * Why a post to a class's main group needs no further approval: one of the three posts the centre allows by name, the
 * approval that covers it (`ask:<id>`, set by the command bus), or a broadcast the management approved.
 */
export type MainClearance = typeof ZOOM_ATTENDANCE | "lesson-reminder" | "friday-table" | "monday-table" | `ask:${string}` | `broadcast:${string}`;

/**
 * Why the outbox does not take a message: a person switched this family off, the group is read only, nobody approved the
 * post, neither a person nor its name says what the group is, or nobody knows the group (never seen, dropped, or of no known kind).
 */
export type Refusal = "family-off" | "read-only" | "needs-approval" | "not-confirmed" | "unknown-group";

/** Each refusal in words: the reason kept in the outbox (English), and what an alert says. */
export const REFUSAL_TEXT: Record<Refusal, { reason: string; vi: string; en: string }> = {
  "family-off": { reason: "family switched off", vi: "ban quản lý đã bảo Vinh ngừng nhắn nhà này", en: "the management told Vinh to stop writing to this family" },
  "read-only": { reason: "read-only group", vi: "nhóm chung của giáo viên, Vinh chỉ đọc (trừ tin điểm danh chuyển tiếp)", en: "the centre-wide staff group, which Vinh only reads (except relayed attendance)" },
  "needs-approval": { reason: "post to a main group not approved", vi: "tin vào nhóm chính chưa được duyệt", en: "a post to a class's main group nobody approved" },
  "not-confirmed": { reason: "group not confirmed", vi: "Vinh chưa chắc nhóm này là nhóm gì", en: "Vinh is not sure what this group is" },
  "unknown-group": { reason: "group unknown", vi: "nhóm không có trong danh sách nhóm của trung tâm", en: "the group is not on the centre's list" },
};

type GateDeps = {
  directory: Pick<Directory, "group"> & Partial<Pick<Directory, "voiceOn">>;
  pinned?: () => { controlGroupId?: string; testGroupId?: string };
};

/**
 * The centre's rules on where the account may write, for every path (features, commands, the pipeline, broadcasts). A group
 * is refused unless it is one of these:
 * - the pinned control and test groups;
 * - a class's teacher group, confirmed by a person or by its plain name;
 * - a class's main group confirmed the same way, with a clearance;
 * - a private or 1-1 group confirmed the same way, unless a person switched that family off (`voiceOn`).
 * The centre-wide staff group is read; only the attendance relay writes there (`ZOOM_ATTENDANCE`). A group nobody knows, or that a person took out, gets nothing. Direct messages are
 * open. Asked when a message is queued and again when it is sent, so a change in between still holds it back.
 */
export function refusalOf(m: { threadId: string; threadKind: ThreadKind }, cleared: string | undefined, d: GateDeps): Refusal | undefined {
  if (m.threadKind === "user") return undefined;
  const pins = d.pinned?.() ?? {};
  if (m.threadId === pins.controlGroupId || m.threadId === pins.testGroupId) return undefined;
  const group = d.directory.group(m.threadId);
  switch (group?.kind) {
    case "staff":
      return cleared !== ZOOM_ATTENDANCE ? "read-only" : group.confirmed ? undefined : "not-confirmed";
    case "teachers":
      return group.confirmed ? undefined : "not-confirmed";
    case "main":
      return !group.confirmed ? "not-confirmed" : cleared === undefined ? "needs-approval" : undefined;
    case "private":
    case "one_to_one":
      return !group.confirmed ? "not-confirmed" : d.directory.voiceOn?.(m.threadId) === true ? undefined : "family-off";
    default:
      return "unknown-group";
  }
}
