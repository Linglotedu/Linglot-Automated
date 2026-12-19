/** Events the Linglot pack emits on the platform's bus; its features' observers may subscribe to them. */
export const LINGLOT_EVENTS = [
  "class.changed",
  "session.planned",
  "session.cancelled",
  "zoom.link.seen",
  "report.received",
  "week.plan.approved",
  "week.posted",
  "assignment.created",
  "lapse.observed",
] as const satisfies readonly (keyof LinglotEvents)[];

export type LinglotEventName = (typeof LINGLOT_EVENTS)[number];

export type AssignmentKind = "workbook" | "k12" | "shadowing" | "summary" | "notebook" | "supplementary" | "test";

export type LinglotEvents = {
  /** A class, its timetable or its breaks changed. `fields` names what changed ("created", "gvId", "slots", "breaks"…). */
  "class.changed": { classId: string; fields: string[]; by: string };
  /** A session was added to the calendar (or brought back after a timetable returned to it). */
  "session.planned": { sessionId: string; classId: string; date: string; startAt: Date };
  "session.cancelled": { sessionId: string; classId: string; reason: string; by: string };
  /** A staff member of the class posted a Zoom link for the session in its main group. */
  "zoom.link.seen": { sessionId: string; classId: string; by: string; at: Date; groupId: string };
  "report.received": { sessionId: string; classId: string; by: string; at: Date };
  "week.plan.approved": { classId: string; isoWeek: string; by: string };
  /** The week's plan reached the main group; `by` is "bot" or the person who posted it. */
  "week.posted": { classId: string; isoWeek: string; by: string; at: Date };
  "assignment.created": { id: string; classId: string; isoWeek: string; kind: AssignmentKind; dueAt: Date; sessionId?: string };
  /** A fact for BQL (never an amount). `shadow` while the feature that saw it runs in shadow mode. */
  "lapse.observed": { personId: string; classId?: string; rule: string; subjectKey: string; coveredByBot: boolean; shadow: boolean };
};

// Fails to compile when an event has a payload type but is not in the list above.
type Missing = Exclude<keyof LinglotEvents, LinglotEventName>;
export const _allLinglotEventsListed: Missing extends never ? true : never = true;

/** Emits a pack event. Handlers run later; a failing handler is logged and never reaches the caller. */
export type LinglotEmit = <K extends LinglotEventName>(name: K, payload: LinglotEvents[K]) => void;
