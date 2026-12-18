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
  text?: string;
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
};

export interface Channel {
  start(onEvent: (e: IncomingEvent) => void): Promise<void>;
  /** Only the outbox calls this. */
  send(msg: OutgoingMessage): Promise<SentRef>;
  react(ref: MessageRef, emoji: string): Promise<void>;
  listGroups(): Promise<GroupInfo[]>;
  groupMembers(groupId: string): Promise<MemberInfo[]>;
  downloadMedia(att: AttachmentRef): Promise<LocalFile>;
  status(): ChannelStatus;
  /** Calls `fn` on every status change; returns a function that stops listening. The bot uses it to raise the takeover alert. */
  onStatus?(fn: (s: ChannelStatus) => void): () => void;
  /**
   * Starts one fresh QR sign-in after the channel gave up (a takeover stop, too many expired QR codes), without a
   * restart of the bot. Throws `SignInRefusedError` while connected or before `start()`. The admin page rate-limits it.
   */
  signInAgain?(): Promise<void>;
}

/** `signInAgain` refused: the channel is connected, or has not been started. */
export class SignInRefusedError extends Error {
  constructor(readonly why: "connected" | "not-started") {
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
  constructor(message: string, readonly maybeSent: boolean, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ChannelSendError";
  }
}
