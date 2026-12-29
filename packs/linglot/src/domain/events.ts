import type { AttachmentRef, IncomingEvent } from "@linglot/core";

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
  "submission.recorded",
  "submission.moved",
  "work.given",
  "screenshot.received",
  "score.recorded",
  "notice.added",
  "week.closed",
  "work.unmarked",
  "stats.posted",
  "results.seen",
  "key.approved",
  "key.missing",
  "solved.changed",
  "grading.drafted",
  "grading.sent",
  "grading.returned",
  "grading.corrected",
  "student.joined",
  "student.left",
  "flag.raised",
  "flag.closed",
  "lapse.decided",
  "note.saved",
  "stats.friday",
  "child.back",
  "notebook.answered",
] as const satisfies readonly (keyof LinglotEvents)[];

export type LinglotEventName = (typeof LINGLOT_EVENTS)[number];

/** `workbook_fix`, `writing_fix`: the books a student copies the corrected Workbook and the corrected writing into. */
export type AssignmentKind = "workbook" | "k12" | "shadowing" | "summary" | "notebook" | "workbook_fix" | "writing_fix" | "supplementary" | "test";

export type NoticeKind = "absence" | "excuse" | "extension" | "dispute" | "question" | "lead";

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
  /** Homework from a student was recorded (not repeated for more pages of the same submission). `isoWeek` is the week it counts in. */
  "submission.recorded": { id: string; studentId: string; classId: string; isoWeek: string; assignmentId?: string; late: boolean; classifiedBy: "rule" | "ai" | "person" };
  /** A recorded hand-in turned out to be for other homework, or for none. `isoWeeks`: the week it left and the one it came to. */
  "submission.moved": { id: string; classId: string; isoWeeks: string[] };
  /**
   * A student's TAK12 or shadowing result screenshot was received (the submissions feature, after the burst of photos
   * ended): the score is read from `attachments` by scores-capture. `submissionId` is the submission it was recorded as.
   */
  "screenshot.received": {
    submissionId: string;
    studentId: string;
    classId: string;
    isoWeek: string;
    kind: "k12" | "shadowing";
    assignmentId?: string;
    threadId: string;
    attachments: AttachmentRef[];
    at: Date;
  };
  /** A score was stored or changed (a person's score is never replaced by the bot's). */
  "score.recorded": { classId: string; isoWeek: string; studentId: string; kind: AssignmentKind; source: string; level?: string; value?: number };
  /** A family member (or a stranger, kind "lead") told Vinh something a person must know. */
  "notice.added": { id: string; kind: NoticeKind; threadId: string; studentId?: string; classId?: string };
  /** The week of a class closed (Sunday 20:00): later work counts in a later week. */
  "week.closed": { classId: string; isoWeek: string; at: Date };
  /** Monday's table waits for these Workbooks: nobody marked them, and Vinh has their photos. */
  "work.unmarked": { classId: string; submissionIds: string[] };
  /** The week's stats reached the main group; `by` approved them. */
  "stats.posted": { classId: string; isoWeek: string; by: string; at: Date };
  /** A person put the week's stats into the class's main group, as whoever looks at every post there recognised. */
  "results.seen": { classId: string; isoWeek: string; by: string; at: Date };
  /** A book page's key was approved, or an approved key was fixed (a new version): drafts made with an older one may be re-scored. */
  "key.approved": { keyId: string; bookId: string; page: number; version: number; by: string };
  /** A teacher corrected an answer in a key Vinh solved himself: work marked with it is marked again. */
  "solved.changed": { keyId: string; bookId: string; page: number };
  /**
   * Grading met a page with no approved key (`bookId` set), or a class whose book nobody named (`bookId` absent): the
   * answer-keys feature asks in the class's teacher group at once, once per book and page (or once per class for the book).
   */
  "key.missing": { classId: string; page?: number; bookId?: string };
  /** The bot marked a submission; the marked pages go to the class's teachers 30 minutes after its last photo, answer or key. */
  "grading.drafted": { gradingId: string; submissionId: string; studentId: string; classId: string; isoWeek: string };
  /** The marked pages are in the class's teacher group and the mark is recorded (again after a correction). The family knows nothing yet. */
  "grading.sent": { gradingId: string; submissionId: string; classId: string; isoWeek: string; studentId: string; at: Date };
  /** A teacher passed the marked pages on to the student: from now on the family may hear the mark. */
  "grading.returned": { gradingId: string; classId: string; isoWeek: string; studentId: string; at: Date };
  /** A GV changed an item's verdict, gave a score of their own, or rewrote the comment. */
  "grading.corrected": { gradingId: string; classId: string; isoWeek: string; studentId: string; kind: "item" | "score" | "comment"; by: string };
  /** A student was added to a class after its first roster import (the first import is the class itself, not new students). */
  "student.joined": { studentId: string; classId: string; at: Date };
  /** A student left the class's roster (kept, inactive). */
  "student.left": { studentId: string; classId: string; at: Date };
  /** A risk flag was raised for a student (Phase 4). `shadow` while the feature that raised it runs in shadow mode. */
  "flag.raised": { flagId: string; studentId: string; classId: string; type: string; shadow: boolean };
  /** A risk flag was closed, by a person or after clean weeks (`by` is "bot" then). */
  "flag.closed": { flagId: string; studentId: string; classId: string; type: string; by: string; reason: string };
  /** BQL confirmed or dismissed a lapse fact. */
  "lapse.decided": { factId: string; decision: "confirmed" | "dismissed"; by: string };
  /** The Friday table of a class is done (posted, or there was none to post): each child's list of missing work may go out. */
  "stats.friday": { classId: string; isoWeek: string; at: Date };
  /** A teacher said a sick student is back in class: their homework is asked for again. */
  "child.back": { studentId: string; classId: string; by: string; at: Date };
  /** One of the management put the student's own work into their group, as a parent does: it counts as the family's. */
  "work.given": { event: IncomingEvent; studentId: string; classId: string };
  /** A knowledge note was stored. */
  "note.saved": { noteId: number; audience: "family" | "staff"; classId?: string; level?: string; by: string };
  /** Someone answered a question a feature asked through `pack.notebook.ask` (`key` is the asker's). */
  "notebook.answered": { questionId: number; key: string; answer: string; by: string; classId?: string };
};

// Fails to compile when an event has a payload type but is not in the list above.
type Missing = Exclude<keyof LinglotEvents, LinglotEventName>;
export const _allLinglotEventsListed: Missing extends never ? true : never = true;

/** Emits a pack event. Handlers run later; a failing handler is logged and never reaches the caller. */
export type LinglotEmit = <K extends LinglotEventName>(name: K, payload: LinglotEvents[K]) => void;
