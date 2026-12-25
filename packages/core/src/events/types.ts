import type { ChannelStatus, IncomingEvent, SentRef } from "../channel/channel.js";

/** Minimal shapes; later tasks refine them without renaming the event keys. */
type AuditEntry = { id: string; action: string; requester: string; status: string; at: Date };
/** An alert in both languages (Telegram, e-mail and the digest show the control room's language). */
export type AlertEvent = { level: "info" | "warn" | "critical"; key: string; titleVi: string; detailVi: string; titleEn: string; detailEn: string };
type WorkflowResult = { workflowId: string; status: "done" | "failed" | "cancelled"; at: Date; outcome?: string };

export type CoreEvents = {
  "message.received": IncomingEvent;
  "group.changed": IncomingEvent;
  "group.classified": { groupId: string; kind: string; classId?: string };
  "action.done": AuditEntry;
  /** A family wrote something only a person may answer (fees, a refund, changing class, a complaint, heated words), or that he could not read: the AI is away (`unread`). */
  "family.needs-person": { threadId: string; msgId: string; senderId: string; topic: "fees" | "policy" | "complaint" | "heat" | "unread"; text: string; at: Date };
  "workflow.finished": WorkflowResult;
  "channel.status": ChannelStatus;
  "send.done": { outboxId: string; sentRef: SentRef };
  "send.skipped": { outboxId: string; reason: string };
  "send.late": { outboxId: string; reason: string };
  "alert.raised": AlertEvent;
};

/** Every key of `CoreEvents`, at run time (the plugin host checks observers against it). */
export const CORE_EVENT_NAMES = [
  "message.received", "group.changed", "group.classified", "action.done", "family.needs-person", "workflow.finished",
  "channel.status", "send.done", "send.skipped", "send.late", "alert.raised",
] as const satisfies readonly (keyof CoreEvents)[];

// Fails to compile when an event is added to CoreEvents but not to the list above.
type Missing = Exclude<keyof CoreEvents, (typeof CORE_EVENT_NAMES)[number]>;
export const _allCoreEventsListed: Missing extends never ? true : never = true;
