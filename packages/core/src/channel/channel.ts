export type ThreadKind = "user" | "group";

export type MessageRef = { msgId: string; cliMsgId: string; threadId: string; threadKind: ThreadKind };

export type GroupInfo = { id: string; name: string; memberCount: number; memberIds?: string[] };

export type MemberInfo = { id: string; displayName: string; isSelf: boolean };

export type AttachmentRef = {
  kind: "photo" | "file" | "link" | "video" | "voice";
  refId: string;
  url?: string;
  name?: string;
  size?: number;
};

export type LocalFile = { path: string; mime: string; bytes: number; sha256: string };

/** A photo or file as the channel downloaded it, before anything is written to disk. */
export type DownloadedMedia = { bytes: Uint8Array; mime: string };

/** The largest photo or file the bot downloads (15 MB). Anything bigger is refused with `MediaError` "too-large". */
export const MAX_MEDIA_BYTES = 15 * 1024 * 1024;

/**
 * Why a photo or file could not be had: "too-large" (over `MAX_MEDIA_BYTES`), "no-link" (the message carried no
 * address to fetch it from), "unsupported" (a kind the bot does not download, such as a link), "not-found" (the
 * service no longer has it), "offline" (no channel to fetch it with), "failed" (anything else: network, disk).
 */
type MediaErrorReason = "too-large" | "no-link" | "unsupported" | "not-found" | "offline" | "failed";

/**
 * The only error a media download or `FeatureCtx.media.get` ends with. A caller catches it and asks the person to send
 * the photo or file again (or to send it another way); it never means the bot is broken.
 */
export class MediaError extends Error {
  constructor(readonly reason: MediaErrorReason, message: string, options?: { cause?: unknown }) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "MediaError";
  }
}

export type GroupEventType = "renamed" | "member_joined" | "member_left" | "self_removed" | "created";

export type IncomingEvent = {
  kind: "message" | "reaction" | "group";
  msgId: string;
  ref: MessageRef;
  threadId: string;
  threadKind: ThreadKind;
  senderId: string;
  senderName: string;
  text?: string;
  mentions: string[];
  /** The message this one answers, with what the channel carries of it (it may be months old and in no memory of ours). */
  quote?: { msgId: string; cliMsgId?: string; senderId: string; senderName?: string; text?: string; at?: Date; attachments?: AttachmentRef[] };
  attachments: AttachmentRef[];
  reaction?: { emoji: string; targetMsgId: string };
  groupEvent?: { type: GroupEventType; name?: string; memberIds?: string[] };
  /** True when a person typed this on the bot's own account (not sent by the outbox). */
  fromSelf?: boolean;
  at: Date;
};

export type OutgoingMessage = {
  threadId: string;
  threadKind: ThreadKind;
  /** The text, in Vietnamese when `textEn` is given. */
  text?: string;
  /**
   * The same text in English. The outbox turns `text` and `textEn` into the language of whoever reads the thread
   * (setting `language.<audience>`) before it stores the message, so the channel never sees this field.
   */
  textEn?: string;
  images?: string[];
  files?: string[];
  quote?: MessageRef;
  mentionIds?: string[];
  pin?: Pin;
};

/**
 * For words alone, into a group: they are to stand at its top, as a note. Where the group does not let him, `text` goes as a message in its place; without a
 * `text` (they have those words already) nothing does.
 */
export type Pin = {
  /** The words of the note, when they are not those of the message. */
  text?: string;
  /** The note he pinned there before (`noteOf`): it gets these words. One that is gone is written anew. */
  note?: string;
};

export type SentRef = {
  /**
   * "0" (`SHOWN_TO_NOBODY`) from Zalo: it took the message, showed it to nobody and keeps no copy, as in a group where only the head and the deputies may write.
   * A note is no message and has a number of its own kind (`noteOf`); `NOT_PINNED`: nothing went.
   */
  msgId: string;
  cliMsgId?: string;
  at: Date;
  /** The other messages the same send became (several pictures): recorded as the account's own, never read as a person typing. */
  also?: string[];
  /** Asked for with `pin`: whether it stands at the top of the group, or the group did not let him. Nobody says so where the program that holds Zalo is older and knows no notes: it went as a message. */
  pinned?: boolean;
};

export const SHOWN_TO_NOBODY = "0";
/** The group let him pin nothing, and there was no message to send in its place. */
export const NOT_PINNED = "";

const NOTE = "note:";
/** How a note is numbered among the messages, and the note of such a number. */
export const noteId = (note: string): string => `${NOTE}${note}`;
export const noteOf = (msgId: string): string | undefined => (msgId.startsWith(NOTE) ? msgId.slice(NOTE.length) : undefined);

export type ChannelStatus = {
  connected: boolean;
  since?: Date;
  account?: { id: string; name: string };
  needsQr?: boolean;
  reason?: string;
  /** With reason `signInWait`: when the channel starts the next QR sign-in. */
  retryAt?: Date;
};

/** Whether "Đăng nhập lại" may start a fresh sign-in now, or why not. */
export type SignInState = "allowed" | SignInRefusal;
export type SignInRefusal = "connected" | "not-started" | "reconnecting" | "qr-live" | "too-soon" | "signing-in";

/** One page of a group's older messages, and where the next (older) one starts; no `next` at the beginning. */
export type OldMessagesPage = { messages: IncomingEvent[]; next?: { before: string; old: boolean } | undefined };

/** What came since a moment. `whole`: this is all of it, nothing else has to be read. */
export type RecentEvents = { events: IncomingEvent[]; whole: boolean };

export interface Channel {
  start(onEvent: (e: IncomingEvent) => void): Promise<void>;
  /** Only the outbox calls this. */
  send(msg: OutgoingMessage): Promise<SentRef>;
  react(ref: MessageRef, emoji: string): Promise<void>;
  /** Takes back a message this account sent ("thu hồi"). Rejects when Zalo refuses: too old, or already gone. */
  unsend?(ref: MessageRef): Promise<void>;
  /**
   * Shows "typing…" in a thread for a few seconds (Zalo's typing bubble). Best effort and never a send: it goes through
   * no outbox and no send limit, and the caller ignores a failure. Only the core's typing indicator calls it.
   */
  typing?(threadId: string, threadKind: ThreadKind): Promise<void>;
  listGroups(): Promise<GroupInfo[]>;
  groupMembers(groupId: string): Promise<MemberInfo[]>;
  /** What was written in a group earlier, newest page first, as far as the group shows it to this account. Read-only; never an event. */
  oldMessages?(groupId: string, from?: OldMessagesPage["next"]): Promise<OldMessagesPage>;
  /** The newest messages and hearts of all chats together, direct ones too, as an app that opens asks for them: at least what came since `since`, as far as it can be had. Read-only; never an event. */
  recent?(since: Date): Promise<RecentEvents>;
  /**
   * Fetches a photo or file a message carried. Read-only (no send, no outbox). At most `maxBytes` (`MAX_MEDIA_BYTES`); any failure
   * rejects with `MediaError`. Features never call it: they use `FeatureCtx.media.get`, which caches the file on disk.
   */
  downloadMedia(att: AttachmentRef, maxBytes?: number): Promise<DownloadedMedia>;
  status(): ChannelStatus;
  /** Calls `fn` on every status change; returns a function that stops listening. The bot uses it to raise the takeover alert. */
  onStatus?(fn: (s: ChannelStatus) => void): () => void;
  /**
   * Starts one fresh QR sign-in after the channel gave up (a takeover stop, expired or failed QR codes), without a
   * restart of the bot. Only from such an end state (`signInAgainState()` is "allowed"); otherwise it throws
   * `SignInRefusedError`. Fresh sign-ins go through the channel's `SignInLimit`.
   */
  signInAgain?(): Promise<void>;
  /**
   * "Quét mã QR mới": a fresh QR sign-in a person chose, whenever the channel is not connected and no QR flow runs
   * (counted by the sign-in limit). Throws `SignInRefusedError` otherwise.
   */
  startQrSignIn?(): Promise<void>;
  /** "allowed", or why "Quét mã QR mới" is refused now (never while a login is running: one Zalo login at a time). */
  qrSignInState?(): SignInState;
  /** "allowed" in an end state; why not while connected, reconnecting or showing a live QR code. */
  signInAgainState?(): SignInState;
}

/** `signInAgain` refused, and why. */
export class SignInRefusedError extends Error {
  constructor(readonly why: SignInRefusal) {
    super(`Sign-in refused: ${why}`);
    this.name = "SignInRefusedError";
  }
}

/**
 * What a channel throws when send() fails. `maybeSent` is true when the message may have reached the
 * recipient anyway (a timeout after the request left, a dropped connection after the server accepted it).
 * The outbox retries only errors with `maybeSent === false`; any other error is treated as uncertain delivery.
 */
export class ChannelSendError extends Error {
  /** The service answered "no" to this send (not a network fault): several in a row in different chats mean the account is refused. */
  readonly refused: boolean;
  constructor(message: string, readonly maybeSent: boolean, options?: { cause?: unknown; refused?: boolean }) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "ChannelSendError";
    this.refused = options?.refused === true;
  }
}
