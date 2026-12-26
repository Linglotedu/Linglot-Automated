import { request, type ClientRequest } from "node:http";
import {
  CHANNEL_REASONS, MAX_MEDIA_BYTES, type AttachmentRef, type Channel, type ChannelStatus, type Clock, type DownloadedMedia, type GroupInfo, type IncomingEvent, type MemberInfo,
  type MessageRef, type OldMessagesPage, type OutgoingMessage, type RecentEvents, type SentRef, type SignInState, type ThreadKind,
} from "@linglot/core";
import { downloadMedia, type DownloadOptions } from "../download.js";
import { asSendError, callBridge, NoAnswerError } from "./client.js";
import { decode, encode, SILENT_AFTER_MS, type BridgeState, type Line, type Method } from "./wire.js";

const REOPEN_AFTER_MS = [1_000, 2_000, 5_000, 10_000];
/** Above everything the channel itself waits for (an upload with files: 90 seconds). */
const CALL_LIMIT_MS = 150_000;

type Log = { info(o: Record<string, unknown>, msg: string): void; warn(o: Record<string, unknown>, msg: string): void; error(o: Record<string, unknown>, msg: string): void };

export type RemoteZaloChannelOptions = DownloadOptions & {
  socketPath: string;
  clock: Clock;
  log: Log;
  /** As `ZaloChannelOptions.onQr`. */
  onQr: (png: Buffer) => void;
};

/**
 * The Zalo channel of a bot whose connection is held by another program (`ZaloBridge`). Stopping it, or losing it, ends only the bot's
 * line: the account stays connected, and what comes meanwhile is asked for with `recent`.
 */
export class RemoteZaloChannel implements Channel {
  private onEvent: ((e: IncomingEvent) => void) | undefined;
  private state: ChannelStatus = { connected: false };
  private again: SignInState = "not-started";
  private qr: SignInState = "not-started";
  private readonly listeners = new Set<(s: ChannelStatus) => void>();
  private req: ClientRequest | undefined;
  /** When the present line stood. */
  private lineSince: Date | undefined;
  private stopped = true;
  private attempts = 0;
  private cancelReopen: (() => void) | undefined;
  private cancelWatch: (() => void) | undefined;
  /** Ends `start()`: the line stands, or the first try failed. */
  private started: (() => void) | undefined;

  constructor(private readonly o: RemoteZaloChannelOptions) {}

  start(onEvent: (e: IncomingEvent) => void): Promise<void> {
    this.stop();
    this.stopped = false;
    this.onEvent = onEvent;
    this.attempts = 0;
    // Said before the line can stand: whoever listens notes that the bot was away and asks for what it missed.
    this.set({ connected: false, reason: CHANNEL_REASONS.connecting });
    return new Promise((resolve) => {
      this.started = resolve;
      this.open();
    });
  }

  /** Ends the bot's line. What is being sent goes on to its end, and the account stays connected. */
  stop(): void {
    this.stopped = true;
    this.cancelReopen?.();
    this.cancelWatch?.();
    const { req } = this;
    this.req = undefined;
    req?.destroy();
    this.started?.();
  }

  status(): ChannelStatus {
    return { ...this.state };
  }

  onStatus(fn: (s: ChannelStatus) => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  send(msg: OutgoingMessage): Promise<SentRef> {
    return this.call<SentRef>("send", msg);
  }

  react(ref: MessageRef, emoji: string): Promise<void> {
    return this.call("react", ref, emoji);
  }

  unsend(ref: MessageRef): Promise<void> {
    return this.call("unsend", ref);
  }

  typing(threadId: string, threadKind: ThreadKind): Promise<void> {
    return this.call("typing", threadId, threadKind);
  }

  listGroups(): Promise<GroupInfo[]> {
    return this.call("listGroups");
  }

  groupMembers(groupId: string): Promise<MemberInfo[]> {
    return this.call("groupMembers", groupId);
  }

  oldMessages(groupId: string, from?: OldMessagesPage["next"]): Promise<OldMessagesPage> {
    return this.call("oldMessages", groupId, ...(from ? [from] : []));
  }

  recent(since: Date): Promise<RecentEvents> {
    return this.call("recent", since);
  }

  /** The bot fetches photos itself: that needs no session. */
  downloadMedia(att: AttachmentRef, maxBytes = MAX_MEDIA_BYTES): Promise<DownloadedMedia> {
    return downloadMedia(att, maxBytes, this.o);
  }

  signInAgain(): Promise<void> {
    return this.signIn("signInAgain");
  }

  startQrSignIn(): Promise<void> {
    return this.signIn("startQrSignIn");
  }

  /** The answer brings the new state along, so that `status()` is right as soon as the call is done. */
  private async signIn(method: "signInAgain" | "startQrSignIn"): Promise<void> {
    const state = await this.call<BridgeState>(method);
    if (this.lineSince !== undefined) this.take({ state });
  }

  signInAgainState(): SignInState {
    return this.again;
  }

  qrSignInState(): SignInState {
    return this.qr;
  }

  private async call<T>(method: Method, ...args: unknown[]): Promise<T> {
    const { req } = this;
    try {
      return (await callBridge({ socketPath: this.o.socketPath, clock: this.o.clock, method, args, limitMs: CALL_LIMIT_MS })) as T;
    } catch (err) {
      // The line has gone as well, also when nothing said so yet: the sender then keeps its message without using a try.
      if (err instanceof NoAnswerError && err.nobody && req !== undefined) this.lost(req, err.message);
      throw asSendError(err);
    }
  }

  private set(next: ChannelStatus): void {
    if (encode(next) === encode(this.state)) return;
    this.state = next;
    for (const fn of this.listeners) {
      try {
        fn(this.status());
      } catch (err) {
        this.o.log.error({ err }, "Status callback threw");
      }
    }
  }

  private open(): void {
    const req = request({ socketPath: this.o.socketPath, path: "/events", agent: false });
    this.req = req;
    let rest = "";
    this.watch(req);
    req.on("error", (err) => this.lost(req, err.message));
    req.on("response", (res) => {
      if (res.statusCode !== 200) return this.lost(req, res.statusCode === 409 ? "another bot is connected to it" : `it answered ${res.statusCode}`);
      this.lineSince = this.o.clock.now();
      res.setEncoding("utf8");
      res.on("data", (part: string) => {
        if (this.req !== req) return;
        this.watch(req);
        const lines = (rest + part).split("\n");
        rest = lines.pop() ?? "";
        for (const line of lines) {
          let said: Line;
          try {
            said = decode(line) as Line;
          } catch {
            return this.lost(req, "it said something unreadable");
          }
          this.take(said);
        }
      });
      res.on("error", (err) => this.lost(req, err.message));
      res.on("close", () => this.lost(req, "it ended the line"));
    });
    req.end();
  }

  /** (Re)arms the watch: a line without a sign of life is dead even when nothing said so. */
  private watch(req: ClientRequest): void {
    this.cancelWatch?.();
    this.cancelWatch = this.o.clock.setTimer(new Date(this.o.clock.now().getTime() + SILENT_AFTER_MS), () => this.lost(req, "silent"));
  }

  private lost(req: ClientRequest, why: string): void {
    if (this.req !== req) return;
    this.req = undefined;
    this.lineSince = undefined;
    this.cancelWatch?.();
    req.destroy();
    const wait = REOPEN_AFTER_MS[Math.min(this.attempts++, REOPEN_AFTER_MS.length - 1)] as number;
    this.o.log.warn({ why, retryMs: wait }, "no line to the Zalo program");
    this.again = this.qr = "reconnecting";
    this.set({ ...(this.state.account ? { account: this.state.account } : {}), connected: false, reason: CHANNEL_REASONS.reconnecting });
    this.cancelReopen = this.o.clock.setTimer(new Date(this.o.clock.now().getTime() + wait), () => this.open());
    this.started?.();
  }

  private take(line: Line): void {
    if ("qr" in line) return this.o.onQr(Buffer.from(line.qr, "base64"));
    if ("event" in line) {
      try {
        this.onEvent?.(line.event);
      } catch (err) {
        this.o.log.error({ err, msgId: line.event.msgId }, "Event handler threw");
      }
      return;
    }
    const { status, signInAgain, qrSignIn } = line.state;
    this.again = signInAgain;
    this.qr = qrSignIn;
    this.attempts = 0;
    // Every line is a connection of its own: what came before it stood is asked for, also when Zalo was connected all the time.
    const since = status.since && this.lineSince && this.lineSince > status.since ? this.lineSince : status.since;
    // Who the account is stays known while the program stops or signs in afresh; only a QR sign-in can bring another one.
    const account = status.account ?? (status.needsQr ? undefined : this.state.account);
    this.set({ ...(account ? { account } : {}), ...status, ...(since ? { since } : {}) });
    this.started?.();
  }
}
