import type { ZodType } from "zod";
import type { Bi } from "../i18n/lang.js";
import type { Reach } from "./access.js";

export type Mode = "off" | "shadow" | "confirm" | "auto";
export const MODE_ORDER: readonly Mode[] = ["off", "shadow", "confirm", "auto"];

/**
 * Who asks for an action. The admin page counts as `admin`: only someone at the machine with the token reaches it.
 * `askedIn`: the group a colleague asked in, when families read there and the answer goes to them alone (`threadId`).
 */
export type Requester =
  | { kind: "scheduler" }
  | { kind: "person"; zaloId: string; threadId: string; askedIn?: string }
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
  /**
   * Staff groups the approval is posted in, instead of one thread or a direct message (a class's teacher group and the
   * operations group for the Monday table): one answer in any of them decides. Who may answer: `zaloIds` and `role`.
   */
  threadIds?: string[];
};

/**
 * `"everyone"` lets any person try the action. Use it only for a reply with no side effects (a polite refusal); the bus refuses
 * to register an "everyone" action that requires approval or lacks `noConfirm`.
 */
export type PermissionRule = "scheduler" | "everyone" | `role:${string}` | `role:${string}(own-class)` | `role:${string}(any-class)`;

/** `messageVi` is the reply; `messageEn` the same reply in English (the outbox picks the reader's language). */
export type ActionResult = {
  messageVi?: string;
  messageEn?: string;
  /** Facts for the conversation. In a record `iDid` holds what he did himself: his answers are checked against it. */
  data?: unknown;
  /** Local pictures that go out with the answer of a conversation with staff (marked pages). */
  images?: string[];
  /** Local files that go out with the answer of a conversation with staff (a table as a Word file). */
  files?: string[];
  /**
   * The same result as a family may read it: asked for by a colleague in a family's group, `text` and these pictures go there, and
   * `note` to the colleague alone. `delivered` is called once the group gets it: what follows from that is recorded only then.
   */
  forFamily?: { text: Bi; note: Bi; delivered?: () => void };
  /** The piece of work its pictures show. A later result of the same turn that does this piece `anew` puts them out of date: they do not go out. */
  piece?: string;
  anew?: string;
  /** A deed that was asked for and could not be done: these words are the answer as they are, so that nothing is promised around them. */
  final?: true;
  /**
   * Done, and its words are no news to whoever asked for it: a 👍 on their message says as much. Never what went to a family or a main group:
   * people answer that report to have it taken back.
   */
  quiet?: true;
  /** Something is said to be missing that may be on its way: the answer to a family waits this many minutes, and a photo of theirs meanwhile withdraws it. */
  unlessPhotoWithin?: number;
};

/** Local pictures and files that go out with a question. */
export type Shown = { images?: string[]; files?: string[] };

/** What a message is about: its words with the quoted ones, the last lines before it, the class of the group or person, and whom the group is about. */
export type Seen = { text: string; before: string[]; classId?: string; subjectId?: string };

/** `reach`: how far the action reaches (see `commands/access.ts`); the bus always fills it in. */
export type ActionSummary = {
  id: string; feature: string; hidden?: boolean; addressedOnly?: boolean; noConfirm?: boolean; readOnly?: boolean;
  reach?: Reach;
  /** The access table's flags (ActionDef.family, classWide, quietInThread). */
  family?: "read" | "notice";
  classWide?: boolean;
  quietInThread?: boolean;
  outsider?: boolean;
};

export function actorOf(r: Requester): string {
  return r.kind === "person" ? `person:${r.zaloId}` : r.kind;
}

/** An action as the conversation sees it (CommandBus.info). */
export type ActionInfo = {
  id: string;
  args: ZodType;
  description?: Bi;
  readOnly?: boolean;
  noConfirm?: boolean;
  opens?: (seen: Seen) => Record<string, unknown>[];
  onlyWhenTold?: boolean;
  verbatim?: string[];
  /** Natural phrasings (ActionDef.examples). */
  examples?: Bi[];
  /** An approval (#A) is asked before it runs, in every mode. */
  needsApproval?: boolean;
  /** A family tool (ActionDef.family): a "notice" runs on a sure guess like a read-only action. */
  family?: "read" | "notice";
  /** Vinh's own bookkeeping (ActionDef.bookkeeping): runs without a read-back. */
  bookkeeping?: boolean;
  /** It takes the answer to a message of its feature (ActionDef.answersUs). */
  answersUs?: boolean;
  asksFirst?: boolean;
  /** The question to put to the person before it runs, word for word (ActionDef.readBack). */
  readBack?: (args: unknown, asker?: Requester) => Bi | undefined;
  /** Reads what that question rests on, first (ActionDef.prepare). */
  prepare?: (args: unknown) => Promise<void>;
  /** What he is about to say he cannot do (ActionDef.cannot). */
  cannot?: (args: unknown) => string | undefined;
  /** It may take minutes (ActionDef.takesLong). */
  takesLong?: boolean;
};
