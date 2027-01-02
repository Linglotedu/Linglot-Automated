import {
  CHANNEL_REASONS,
  ChannelSendError,
  noteId,
  noteOf,
  NOT_PINNED,
  SHOWN_TO_NOBODY,
  SignInRefusedError,
  TAKEOVER_REASON,
  type SignInLimit,
  type SignInState,
  TakeoverGuard,
  type AttachmentRef,
  type Channel,
  type ChannelStatus,
  type Clock,
  type GroupInfo,
  type IncomingEvent,
  type DownloadedMedia,
  MediaError,
  type MemberInfo,
  type MessageRef,
  type OldMessagesPage,
  type OutgoingMessage,
  type Pin,
  type RecentEvents,
  type SentRef,
} from "@linglot/core";

export type FakeReaction = { ref: MessageRef; emoji: string };

/** How long the fake waits before winning the account back after a first takeover (the Zalo channel's first reconnect delay). */
const TAKEOVER_RECONNECT_MS = 5_000;

/** An in-memory channel for tests. Nothing here ever touches a network. */
export class FakeChannel implements Channel {
  sent: OutgoingMessage[] = [];
  /** Every message sent, with the clock's time (the epoch when the fake has no clock). */
  sentLog: { at: Date; message: OutgoingMessage }[] = [];
  reactions: FakeReaction[] = [];
  groups: GroupInfo[] = [];
  members = new Map<string, MemberInfo[]>();
  /** Photos and files `downloadMedia` can return, by `refId` (see `addMedia`). Any other ref is "not-found". */
  media = new Map<string, DownloadedMedia>();
  /** Every download asked for, in order (a cached `media.get` asks nothing). */
  downloads: AttachmentRef[] = [];

  private onEvent: ((e: IncomingEvent) => void) | undefined;
  private readonly statusListeners = new Set<(s: ChannelStatus) => void>();
  private current: ChannelStatus;
  private counter = 0;
  private nextSendError: Error | undefined;
  private guard = new TakeoverGuard();
  private cancelReconnect: (() => void) | undefined;

  constructor(private readonly opts: { clock?: Clock; account?: { id: string; name: string } } = {}) {
    const account = opts.account ?? { id: "fake-account", name: "Tài khoản thử" };
    this.current = { connected: true, account, ...(opts.clock ? { since: opts.clock.now() } : {}) };
  }

  /** Like the Zalo channel, a start (a new sign-in) forgets earlier takeovers and connects again after any disconnect. */
  start(onEvent: (e: IncomingEvent) => void): Promise<void> {
    this.onEvent = onEvent;
    this.cancelReconnect?.();
    this.cancelReconnect = undefined;
    if (!this.current.connected) this.reconnect();
    this.guard = new TakeoverGuard();
    return Promise.resolve();
  }

  /** Groups where Zalo takes a message and shows it to nobody (only their head and deputies may write). */
  readonly hides = new Set<string>();
  /** The notes at the top of the groups, as they read now: what was pinned stands here and not in `sent`. */
  readonly notes: { id: string; threadId: string; text: string; at: Date }[] = [];
  /** Groups that do not let him pin. */
  readonly pinsNot = new Set<string>();

  /** As on Zalo: a note he changes keeps its number, one that is gone is written anew, and where he may not pin the message goes in its place. */
  private pin(msg: OutgoingMessage, pin: Pin): Promise<SentRef> {
    const at = this.opts.clock?.now() ?? new Date(0);
    if (this.pinsNot.has(msg.threadId)) {
      if (msg.text === undefined) return Promise.resolve({ msgId: NOT_PINNED, at, pinned: false });
      const plain = { ...msg };
      delete plain.pin;
      return this.send(plain).then((ref) => ({ ...ref, pinned: false }));
    }
    const words = { text: pin.text ?? msg.text ?? "", at };
    const old = this.notes.find((n) => n.threadId === msg.threadId && n.id === pin.note);
    const note = old !== undefined ? Object.assign(old, words) : { id: `n${++this.counter}`, threadId: msg.threadId, ...words };
    if (old === undefined) this.notes.push(note);
    return Promise.resolve({ msgId: noteId(note.id), at, pinned: true });
  }

  send(msg: OutgoingMessage): Promise<SentRef> {
    if (this.nextSendError) {
      const err = this.nextSendError;
      this.nextSendError = undefined;
      return Promise.reject(err);
    }
    if (!this.current.connected) return Promise.reject(new ChannelSendError("Fake channel is not connected", false));
    if (msg.pin !== undefined && msg.threadKind === "group") return this.pin(msg, msg.pin);
    if (this.hides.has(msg.threadId)) return Promise.resolve({ msgId: SHOWN_TO_NOBODY, at: this.opts.clock?.now() ?? new Date(0) });
    this.sent.push(msg);
    this.sentLog.push({ at: this.opts.clock?.now() ?? new Date(0), message: msg });
    const msgId = `sent-${++this.counter}`;
    // As on Zalo: the text of a post with several pictures is one message, and so is each picture.
    const also = (msg.images?.length ?? 0) > 1 ? (msg.images ?? []).map((_, i) => `${msgId}-p${i + 1}`) : [];
    return Promise.resolve({ msgId, cliMsgId: `cli-${msgId}`, at: this.opts.clock?.now() ?? new Date(0), ...(also.length > 0 ? { also } : {}) });
  }

  /** Typing bubbles shown, in order. */
  typings: { threadId: string; threadKind: "user" | "group"; at: Date }[] = [];
  /** When set, `typing` rejects with it (the indicator must swallow it). */
  typingError: Error | undefined;

  typing(threadId: string, threadKind: "user" | "group"): Promise<void> {
    if (this.typingError) return Promise.reject(this.typingError);
    this.typings.push({ threadId, threadKind, at: this.opts.clock?.now() ?? new Date(0) });
    return Promise.resolve();
  }

  react(ref: MessageRef, emoji: string): Promise<void> {
    this.reactions.push({ ref, emoji });
    return Promise.resolve();
  }

  /** What was taken back. */
  unsent: MessageRef[] = [];
  unsend(ref: MessageRef): Promise<void> {
    const at = this.notes.findIndex((n) => n.threadId === ref.threadId && n.id === noteOf(ref.msgId));
    if (at !== -1) this.notes.splice(at, 1);
    this.unsent.push(ref);
    return Promise.resolve();
  }

  listGroups(): Promise<GroupInfo[]> {
    // As on Zalo, the list says who is in each group: from `members` when the group names nobody itself.
    return Promise.resolve(this.groups.map((g) => (g.memberIds === undefined && this.members.has(g.id) ? { ...g, memberIds: (this.members.get(g.id) ?? []).map((m) => m.id) } : { ...g })));
  }

  groupMembers(groupId: string): Promise<MemberInfo[]> {
    return Promise.resolve([...(this.members.get(groupId) ?? [])]);
  }

  /** What `oldMessages` gives per group: messages written while nobody listened (see `wrote`). One page per group. */
  history = new Map<string, IncomingEvent[]>();
  /** Every group asked for, in order. */
  historyReads: { groupId: string; at: Date }[] = [];
  /** Groups whose older messages Zalo refuses. */
  historyRefused = new Set<string>();

  oldMessages(groupId: string): Promise<OldMessagesPage> {
    this.historyReads.push({ groupId, at: this.opts.clock?.now() ?? new Date(0) });
    if (this.historyRefused.has(groupId)) return Promise.reject(new Error("refused"));
    return Promise.resolve({ messages: [...(this.history.get(groupId) ?? [])].reverse() });
  }

  /** When the newest of all chats were asked for. */
  recentReads: Date[] = [];
  /** How many of the newest `recent` gives. */
  recentMax = 50;

  recent(): Promise<RecentEvents> {
    this.recentReads.push(this.opts.clock?.now() ?? new Date(0));
    return Promise.resolve({ events: [...this.history.values()].flat().sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, this.recentMax), whole: false });
  }

  /** Somebody writes while the account does not listen: no event, only in the chat's history. */
  wrote(partial: Partial<IncomingEvent> & { threadId: string; at: Date }): void {
    this.history.set(partial.threadId, [...(this.history.get(partial.threadId) ?? []), this.event(partial)]);
  }

  /** Makes `refId` downloadable. */
  addMedia(refId: string, bytes: Uint8Array | string, mime = "image/jpg"): void { // as Zalo labels its photos
    this.media.set(refId, { bytes: typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes, mime });
  }

  downloadMedia(att: AttachmentRef): Promise<DownloadedMedia> {
    this.downloads.push(att);
    const m = this.media.get(att.refId);
    return m ? Promise.resolve(m) : Promise.reject(new MediaError("not-found", `Fake channel has no media ${att.refId}`));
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
    if (!this.onEvent) throw new Error("FakeChannel: start() has not been called");
    this.onEvent(this.event(partial));
  }

  private event(partial: Partial<IncomingEvent>): IncomingEvent {
    const e = Object.fromEntries(Object.entries(partial).filter(([, v]) => v !== undefined)) as Partial<IncomingEvent>;
    const n = ++this.counter;
    const msgId = e.msgId ?? `in-${n}`;
    const threadId = e.threadId ?? "thread-1";
    const threadKind = e.threadKind ?? "group";
    return {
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
  }

  disconnect(code?: number): void {
    this.setStatus({ connected: false, ...(this.current.account ? { account: this.current.account } : {}), reason: code === undefined ? CHANNEL_REASONS.disconnected : `${CHANNEL_REASONS.disconnected} (${code})` });
  }

  /**
   * Another session takes the account over (Zalo close code 3000), with the Zalo channel's rule: the first time the fake
   * reconnects after 5 s; a second takeover within 10 minutes stops it (reason `TAKEOVER_REASON`) until `start()`.
   */
  takeover(): void {
    const at = this.opts.clock?.now() ?? new Date(0);
    this.cancelReconnect?.();
    this.cancelReconnect = undefined;
    const account = this.current.account ? { account: this.current.account } : {};
    if (this.guard.onClose(3000, at) === "stop") {
      this.setStatus({ connected: false, ...account, reason: TAKEOVER_REASON });
      return;
    }
    this.setStatus({ connected: false, ...account, reason: CHANNEL_REASONS.reconnecting });
    if (!this.opts.clock) return this.reconnect();
    this.cancelReconnect = this.opts.clock.setTimer(new Date(at.getTime() + TAKEOVER_RECONNECT_MS), () => {
      this.cancelReconnect = undefined;
      this.reconnect();
    });
  }

  /** How many fresh sign-ins `signInAgain()` started. */
  signIns = 0;
  /** Like the Zalo channel's: each fresh sign-in is recorded; over the limit the fake waits (status `signInWait`). */
  signInLimit: SignInLimit | undefined;
  /** A QR flow is running (after `signInAgain()`, until `expireQr()` or `reconnect()`). */
  private qrLive = false;

  /** Like the Zalo channel: allowed only in an end state (not connected, not reconnecting, no live QR). */
  signInAgainState(): SignInState {
    if (!this.onEvent) return "not-started";
    if (this.current.connected) return "connected";
    if (this.current.reason === CHANNEL_REASONS.reconnecting || this.current.reason === CHANNEL_REASONS.connecting) return "reconnecting";
    if (this.qrLive) return "qr-live";
    return "allowed";
  }

  /** Whether the saved session still signs in (then "Đăng nhập lại" connects without a QR and counts nothing). */
  sessionWorks = false;
  /** No network: "Đăng nhập lại" starts no QR and the channel keeps waiting (`needsSignIn`). */
  offline = false;
  /** How many saved-session sign-ins `signInAgain()` made. */
  sessionSignIns = 0;

  /**
   * Like the Zalo channel: the saved session first (`sessionWorks`), else a QR sign-in that waits for a scan
   * (`needsQr`) until the test calls `reconnect()` or `expireQr()`, and that the limit counts.
   */
  signInAgain(): Promise<void> {
    const st = this.signInAgainState();
    if (st !== "allowed") return Promise.reject(new SignInRefusedError(st));
    this.cancelReconnect?.();
    this.cancelReconnect = undefined;
    this.guard = new TakeoverGuard();
    if (this.sessionWorks) {
      this.sessionSignIns++;
      this.reconnect();
      return Promise.resolve();
    }
    if (this.offline) {
      // Like the Zalo channel: no network is not a refusal, so no QR; it keeps waiting for the network.
      this.goOffline();
      return Promise.resolve();
    }
    const wait = this.signInLimit?.state().nextAt;
    if (wait) {
      this.setStatus({ connected: false, needsQr: true, reason: CHANNEL_REASONS.signInWait, retryAt: wait });
      return Promise.resolve();
    }
    this.signInLimit?.record();
    this.signIns++;
    this.qrLive = true;
    this.setStatus({ connected: false, needsQr: true, reason: CHANNEL_REASONS.waitingQr });
    return Promise.resolve();
  }

  /** A login hung for 10 minutes: the Zalo channel's `loginStuck` status (the bot alerts, and the process that holds the connection ends). */
  loginStuck(): void {
    this.setStatus({ connected: false, ...(this.current.account ? { account: this.current.account } : {}), reason: CHANNEL_REASONS.loginStuck });
  }

  /** No answer from Zalo: the Zalo channel's `offline` state (waiting for the network, slow retry). */
  goOffline(): void {
    this.cancelReconnect?.();
    this.cancelReconnect = undefined;
    this.qrLive = false;
    this.setStatus({ connected: false, ...(this.current.account ? { account: this.current.account } : {}), reason: CHANNEL_REASONS.offline });
  }

  /** "Quét mã QR mới": like the Zalo channel, whenever not connected and no QR is live; counted by the limit. */
  qrSignInState(): SignInState {
    if (!this.onEvent) return "not-started";
    if (this.current.connected) return "connected";
    if (this.qrLive) return "qr-live";
    if (this.current.reason === CHANNEL_REASONS.connecting) return "signing-in";
    return "allowed";
  }

  startQrSignIn(): Promise<void> {
    const st = this.qrSignInState();
    if (st !== "allowed") return Promise.reject(new SignInRefusedError(st));
    const wait = this.signInLimit?.state().nextAt;
    if (wait) {
      this.setStatus({ connected: false, needsQr: true, reason: CHANNEL_REASONS.signInWait, retryAt: wait });
      return Promise.resolve();
    }
    this.signInLimit?.record();
    this.signIns++;
    this.qrLive = true;
    this.setStatus({ connected: false, needsQr: true, reason: CHANNEL_REASONS.waitingQr });
    return Promise.resolve();
  }

  /** A background try with the saved session is under way (the Zalo channel's slow retry). */
  retrying(): void {
    this.setStatus({ connected: false, ...(this.current.account ? { account: this.current.account } : {}), reason: CHANNEL_REASONS.connecting });
  }

  /** Reconnecting failed again and again: the Zalo channel's `needsSignIn` end state (no more automatic tries). */
  giveUpReconnecting(): void {
    this.cancelReconnect?.();
    this.cancelReconnect = undefined;
    this.qrLive = false;
    this.setStatus({ connected: false, ...(this.current.account ? { account: this.current.account } : {}), reason: CHANNEL_REASONS.needsSignIn });
  }

  /** The running QR flow ends with expired codes (the Zalo channel's `qrExpired` end state). */
  expireQr(): void {
    this.qrLive = false;
    this.setStatus({ connected: false, needsQr: true, reason: CHANNEL_REASONS.qrExpired });
  }

  reconnect(): void {
    this.qrLive = false;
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
