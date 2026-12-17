import type {
  AttachmentRef,
  Channel,
  ChannelStatus,
  Clock,
  GroupInfo,
  IncomingEvent,
  LocalFile,
  MemberInfo,
  MessageRef,
  OutgoingMessage,
  SentRef,
} from "@linglot/core";

export type FakeReaction = { ref: MessageRef; emoji: string };

/** An in-memory channel for tests. Nothing here ever touches a network. */
export class FakeChannel implements Channel {
  sent: OutgoingMessage[] = [];
  reactions: FakeReaction[] = [];
  groups: GroupInfo[] = [];
  members = new Map<string, MemberInfo[]>();

  private onEvent: ((e: IncomingEvent) => void) | undefined;
  private readonly statusListeners = new Set<(s: ChannelStatus) => void>();
  private current: ChannelStatus;
  private counter = 0;
  private nextSendError: Error | undefined;

  constructor(private readonly opts: { clock?: Clock; account?: { id: string; name: string } } = {}) {
    const account = opts.account ?? { id: "fake-account", name: "Tài khoản thử" };
    this.current = { connected: true, account, ...(opts.clock ? { since: opts.clock.now() } : {}) };
  }

  start(onEvent: (e: IncomingEvent) => void): Promise<void> {
    this.onEvent = onEvent;
    return Promise.resolve();
  }

  send(msg: OutgoingMessage): Promise<SentRef> {
    if (this.nextSendError) {
      const err = this.nextSendError;
      this.nextSendError = undefined;
      return Promise.reject(err);
    }
    this.sent.push(msg);
    const msgId = `sent-${++this.counter}`;
    return Promise.resolve({ msgId, cliMsgId: `cli-${msgId}`, at: this.opts.clock?.now() ?? new Date(0) });
  }

  react(ref: MessageRef, emoji: string): Promise<void> {
    this.reactions.push({ ref, emoji });
    return Promise.resolve();
  }

  listGroups(): Promise<GroupInfo[]> {
    return Promise.resolve([...this.groups]);
  }

  groupMembers(groupId: string): Promise<MemberInfo[]> {
    return Promise.resolve([...(this.members.get(groupId) ?? [])]);
  }

  downloadMedia(att: AttachmentRef): Promise<LocalFile> {
    return Promise.resolve({ path: `fake://${att.refId}`, mime: "application/octet-stream", bytes: 0, sha256: "0".repeat(64) });
  }

  status(): ChannelStatus {
    return this.current;
  }

  /** Calls `fn` on every status change (disconnect, reconnect). Returns a function that stops listening. */
  onStatus(fn: (s: ChannelStatus) => void): () => void {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  /** Builds a full event from the given parts (defaults fill the rest) and hands it to the listener. */
  deliver(partial: Partial<IncomingEvent> = {}): void {
    const e = Object.fromEntries(Object.entries(partial).filter(([, v]) => v !== undefined)) as Partial<IncomingEvent>;
    if (!this.onEvent) throw new Error("FakeChannel: start() has not been called");
    const n = ++this.counter;
    const msgId = e.msgId ?? `in-${n}`;
    const threadId = e.threadId ?? "thread-1";
    const threadKind = e.threadKind ?? "group";
    const event: IncomingEvent = {
      kind: "message",
      senderId: "user-1",
      senderName: "Người thử",
      mentions: [],
      attachments: [],
      at: this.opts.clock?.now() ?? new Date(0),
      ...e,
      msgId,
      threadId,
      threadKind,
      ref: e.ref ?? { msgId, cliMsgId: `cli-${msgId}`, threadId, threadKind },
    };
    this.onEvent(event);
  }

  disconnect(code?: number): void {
    this.setStatus({ connected: false, ...(this.current.account ? { account: this.current.account } : {}), reason: code === undefined ? "disconnected" : `disconnected (${code})` });
  }

  reconnect(): void {
    this.setStatus({ connected: true, ...(this.current.account ? { account: this.current.account } : {}), ...(this.opts.clock ? { since: this.opts.clock.now() } : {}) });
  }

  /** The next send() rejects with `err`; later ones succeed again. */
  failNextSend(err: Error): void {
    this.nextSendError = err;
  }

  private setStatus(s: ChannelStatus): void {
    this.current = s;
    for (const fn of [...this.statusListeners]) fn(s);
  }
}
