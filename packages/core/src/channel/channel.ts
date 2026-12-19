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
  quote?: { msgId: string; senderId: string };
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
};

export type SentRef = { msgId: string; cliMsgId?: string; at: Date };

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

export interface Channel {
  start(onEvent: (e: IncomingEvent) => void): Promise<void>;
  /** Only the outbox calls this. */
  send(msg: OutgoingMessage): Promise<SentRef>;
  react(ref: MessageRef, emoji: string): Promise<void>;
  /**
   * Shows "typing…" in a thread for a few seconds (Zalo's typing bubble). Best effort and never a send: it goes through
   * no outbox and no send limit, and the caller ignores a failure. Only the core's typing indicator calls it.
   */
  typing?(threadId: string, threadKind: ThreadKind): Promise<void>;
  listGroups(): Promise<GroupInfo[]>;
  groupMembers(groupId: string): Promise<MemberInfo[]>;
  downloadMedia(att: AttachmentRef): Promise<LocalFile>;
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
