import type { z } from "zod";
import type { FeatureCtx } from "../features/feature.js";
import type { AttachmentRef, OutgoingMessage } from "../channel/channel.js";
import type { MainClearance } from "../outbox/gate.js";
import type { EnqueueResult, Priority } from "../outbox/outbox.js";
import type { Directory } from "../directory/directory.js";
import type { Pinned } from "../pipeline/relevance.js";
import type { SettingsRegistry } from "../settings/settings.js";
import type { Logger } from "../log/logger.js";
import type { TemplatesPort } from "../features/templates.js";
import type { Bi } from "../i18n/lang.js";
import type { ActionResult, ApproverSpec, Mode, PermissionRule, Requester, Seen, Shown } from "./types.js";
import type { Reach } from "./access.js";

export type ActionCtx = {
  /** "shadow" means: do not change anything real; `send` then stores drafts. */
  mode: Mode;
  requester: Requester;
  correlationId: string;
  reason: string;
  /**
   * Queues a message through the outbox under this action's feature. The default idempotency key is derived from the action
   * and its key. `cleared`: why a post to a class's main group needs no approval (an approval by the management is added by
   * the bus). `deadline`: past it the outbox emits `send.late` for the still-queued message (the feature drops it).
   */
  send(m: OutgoingMessage, o?: { priority?: Priority; idempotencyKey?: string; deadline?: Date; cleared?: MainClearance }): EnqueueResult;
  log: Pick<Logger, "info" | "warn" | "error">;
  /** When this run follows an approval: the Zalo id of the person who approved it. */
  approvedBy?: string;
  /** The owning feature's context (its db, settings, templates and pack services). Set by the plugin host when it registers the action. */
  feature?: FeatureCtx;
  /**
   * The photos and PDF files the person's message is about (its own, the quoted ones, or their last ones); only in a conversation with staff.
   * In a reply to a picture of his: only what they sent since.
   */
  attachments?: AttachmentRef[];
  /** The sending of his own the message replies to (its id in the outbox); only in a conversation with staff. */
  repliesTo?: string;
  /** What the person wrote, word for word; only in a conversation with staff. */
  words?: string;
};

/** What an approval text may read, so it is built from what will run and not from what the caller says. Read-only. */
export type ActionView = {
  directory: Pick<Directory, "group" | "activeGroups">;
  pinned: () => Pinned;
  settings: Pick<SettingsRegistry, "effective">;
  now: () => Date;
  /** The owning feature's templates. */
  templates: TemplatesPort;
};

export type ActionDef<A> = {
  id: string;
  feature: string;
  args: z.ZodType<A>;
  permission: PermissionRule[];
  /** The classId used by `role:x(own-class)` rules. */
  scope?: (a: A) => string | undefined;
  idempotencyKey: (a: A) => string;
  /** Who approves in confirm mode. Default: role bql. */
  approver?: (a: A) => ApproverSpec;
  /** Approval that applies in every mode, including auto. */
  requiresApproval?: ApproverSpec | ((a: A) => ApproverSpec);
  /** What the approver is shown. */
  describeVi?: (a: A, view: ActionView) => string;
  /** The same in English (the outbox shows the approver's language). */
  describeEn?: (a: A, view: ActionView) => string;
  /**
   * The question put to the person before it runs, when only the tool knows what it will do (how many groups will get
   * messages, which piece of work goes to whom). It is asked word for word, also when the command was typed out exactly, and it is
   * the approval's text. What one message asks of the tool for several is one question, and one yes.
   * Undefined: there is nothing to do, so nothing to ask; the action then runs at once and says so. `asker`: who wants it, and where they wrote.
   */
  readBack?: (a: A, feature?: unknown, asker?: Requester) => Bi | undefined;
  /** Reads what the question of `readBack` rests on, just before it is put together. It changes nothing people see; when it fails, the question is asked with what is known. */
  prepare?: (a: A, feature?: unknown) => Promise<void>;
  /**
   * What the approver's "sửa: …" makes of the arguments: the old approval closes and a new one opens for the result. Only
   * for an action that sends a text the approver was shown; without it "sửa: …" is answered with how to approve or refuse.
   */
  revise?: (a: A, edit: string) => A;
  /** A step of a larger command: never offered to the conversation or the help text, reachable only through the command bus. */
  internal?: boolean;
  /** Offered only when the message is addressed to the bot or comes from someone with a role. */
  addressedOnly?: boolean;
  /** Left out of the help text. */
  hiddenFromHelp?: boolean;
  /**
   * What the action does, in both languages: the AI reads it to pick an action. Without it the command's label from its
   * intent is used, else the id.
   */
  description?: Bi;
  /**
   * The action only reads and replies: it changes nothing, sends nothing outside the reply and opens no approval. Only a
   * read-only `noConfirm` action may run at once in a conversation; any other waits for the person's 'đúng' first.
   * Leave it unset when in doubt: unset is the safe side.
   */
  readOnly?: boolean;
  /**
   * A record he has open before he reads a message: which ones (their arguments) from what is being talked about. They are
   * read through the bus like any other, so nobody is shown what they may not see. Read-only `noConfirm` actions only.
   */
  opens?: (seen: Seen, feature?: unknown) => Record<string, unknown>[];
  /**
   * How far the action reaches, for the access table (`commands/access.ts`): "read" (changes and sends nothing),
   * "thread" (only the thread it is asked in), "class" (one class's groups), "multi" (several groups or classes),
   * "system" (sending as a whole, settings, roles). Unset: read-only → "read", own-class rules only → "class", else
   * "multi". It decides where the action may be asked for and who may ask (see the table), on top of `permission`.
   */
  reach?: Reach;
  /**
   * A family tool: parents, students and unknown members of a confirmed family thread may use it there (the access
   * table's family layer). "read" answers from facts and must be `readOnly`; "notice" only records and tells staff (a
   * fixed, harmless notice, so it may run at once). Both must be `noConfirm`, open no approval and
   * reach no further than "thread": no read-back, suggestion or approval text ever appears in a family place. The
   * action's permission must still let the person attempt it (usually "everyone").
   */
  family?: "read" | "notice";
  /** A family "read" that may also answer in a class main group: it gives class facts only, never one child's. */
  classWide?: boolean;
  /**
   * A staff request that touches only the thread it is asked in (reach "thread"): in a main, private or 1-1 group of
   * the staff member's own class it runs at once, quietly, with no read-back. Elsewhere the table applies as usual.
   */
  quietInThread?: boolean;
  /** Natural ways a person might ask for it, in both languages ("nhắn cả lớp B1.7 mai nghỉ"): the guide and the AI read them. */
  examples?: Bi[];
  /**
   * Argument names whose value must be the person's own words (a message to send): a read-back holds them word for word,
   * and what a notice or bookkeeping carries is replaced by the whole message when the model reworded it.
   */
  verbatim?: string[];
  /**
   * It runs at once and nobody can take it back: a family reads what he sends, a message he takes away is gone. A small call first reads whether he
   * was told to do it: “em trả bài cho bạn ấy chưa” is a question, not an order.
   */
  onlyWhenTold?: boolean;
  /**
   * It stays inside and is undone by saying so: Vinh's own notes and questions, and what a colleague tells him to record (a
   * timetable, a mark, who teaches). In a conversation it runs at once, with no read-back, and the answer says what was done.
   * Never for what sends something to a class's main group, a family or another person (but for marked work on its way to its
   * family, `grading.sendMarked`, which has a question of its own, `readBack`), or destroys what cannot be brought back. Must be
   * `noConfirm` and open no approval of its own.
   */
  bookkeeping?: boolean;
  /** What goes out with the question that asks for its approval, from its arguments. */
  shows?: (a: A) => Shown;
  /** Bookkeeping that is asked back once in a conversation all the same (who may see and do things). */
  asksFirst?: boolean;
  /**
   * It records what people answer to a message of this feature (“đăng rồi ạ”, “chuyển rồi nhé”): where the feature wrote within the last day it
   * is on the table without being looked for, so that nobody who answered is asked again.
   */
  answersUs?: boolean;
  /**
   * With these arguments it says that something cannot be done: what, in words. In a conversation the tools he has not seen are
   * searched for it first, so that nobody hears “I cannot” about something he can do.
   */
  cannot?: (a: A) => string | undefined;
  /** It may take minutes: a 👍 on the message that asked for it says at once that he is at it. */
  takesLong?: boolean;
  /** For someone with no role who writes by direct message (passing their words on): offered and run only there. */
  outsider?: boolean;
  /**
   * In `confirm` mode this action does not ask for approval by itself. Only for read-only actions, or for a step of a command
   * whose later step asks (so the person is asked once, not twice). Never for an action that changes something by itself.
   */
  noConfirm?: boolean;
  /**
   * Does the work. When `ctx.mode === "shadow"` it must not change anything except through `ctx.send` (which then stores drafts):
   * `requiresApproval` is skipped in shadow mode on that assumption. It must also be safe to run twice apart from its sends,
   * because a crash between the run and the idempotency row lets the same command run again.
   */
  run: (ctx: ActionCtx, a: A) => Promise<ActionResult>;
};

export function defineAction<A>(d: ActionDef<A>): ActionDef<A> {
  return d;
}

/** An action of any argument type, as the bus stores it. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyActionDef = ActionDef<any>;
