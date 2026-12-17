import {
  ChannelSendError,
  type AttachmentRef,
  type Channel,
  type ChannelStatus,
  type Clock,
  type GroupInfo,
  type IncomingEvent,
  type LocalFile,
  type MemberInfo,
  type MessageRef,
  type OutgoingMessage,
  type SentRef,
} from "@linglot/core";
import { LoginQRCallbackEventType, ThreadType, Zalo, ZaloApiError, type API, type LoginQRCallbackEvent, type MessageContent, type Reactions, type SendMessageQuote } from "zca-js";
import { NotSupportedError } from "./errors.js";
import { normalizeZca } from "./normalize.js";
import { RawMessageCache } from "./raw-cache.js";
import { emojiToIcon } from "./reactions.js";
import { SessionStore, type SavedSession } from "./session.js";
import { TAKEOVER_CODES, TakeoverGuard } from "./takeover.js";

/** The slice of zca-js's `API` the channel uses. Tests pass a stub of this shape; production passes the real one. */
export type ZcaApiLike = {
  listener: {
    on(event: string, cb: (...args: never[]) => void): unknown;
    start(opts?: { retryOnClose?: boolean }): void;
    stop(): void;
  };
  sendMessage(content: MessageContent, threadId: string, type?: ThreadType): Promise<{ message: { msgId: number | string } | null }>;
  addReaction(icon: Reactions, dest: { data: { msgId: string; cliMsgId: string }; threadId: string; type: ThreadType }): Promise<unknown>;
  getAllGroups(): Promise<{ gridVerMap: Record<string, string> }>;
  getGroupInfo(ids: string | string[]): Promise<{ gridInfoMap: Record<string, ZcaGroupInfo> }>;
  getOwnId(): string;
  fetchAccountInfo(): Promise<{ profile: { displayName?: string; zaloName?: string } }>;
  getCookie(): { toJSON(): { cookies: unknown[] } | undefined | null };
  getContext(): { imei: string; userAgent: string };
};

export type ZcaGroupInfo = {
  groupId: string;
  name: string;
  totalMember?: number;
  memberIds?: string[];
  memVerList?: string[];
  currentMems?: { id: string; dName?: string; zaloName?: string }[];
};

export type ZcaClientLike = {
  login(session: SavedSession): Promise<ZcaApiLike>;
  loginQR(opts: { qrPath?: string }, callback: (e: LoginQRCallbackEvent) => unknown): Promise<ZcaApiLike>;
};

export type ZcaFactory = () => ZcaClientLike;

/** selfListen is on so the bot sees posts a person types on the account (the core matches them against the outbox). */
const defaultFactory: ZcaFactory = () => new Zalo({ selfListen: true, logging: false }) as unknown as ZcaClientLike;

export type ChannelLog = {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
};

export type ZaloChannelOptions = {
  sessionFile: string;
  selfNames: string[];
  /** Receives the QR code as PNG bytes. The channel never opens or displays it. */
  onQr: (png: Buffer) => void;
  clock: Clock;
  log: ChannelLog;
  zcaFactory?: ZcaFactory;
  productionAccountId?: string;
  host: "windows-service" | "linux-docker" | "dev";
  allowProductionInDev?: boolean;
  /** Called with every status change (sign-in, connect, drop, takeover stop). */
  onStatus?: (s: ChannelStatus) => void;
  /** How long send() waits for Zalo to echo our own message, which carries the cliMsgId reactions need. */
  echoWaitMs?: number;
  /** How often the session file is rewritten. Default 30 minutes. */
  sessionRefreshMs?: number;
};

export const DEV_PRODUCTION_REASON = "dev clone must not sign in to production";
export const TAKEOVER_REASON = "another session";

const GROUP_BATCH = 50;
const PRE_REQUEST_ERROR = /^(Missing|Invalid|Failed to encrypt|Exceed|Thread type|File .* size exceed|This kind of)/u;

/** Maps a zca-js failure to the outbox's retry rule: only errors raised before anything left may be retried. */
export function classifySendError(err: unknown): ChannelSendError {
  if (err instanceof ChannelSendError) return err;
  const message = err instanceof Error ? err.message : String(err);
  if (err instanceof ZaloApiError && (typeof err.code === "number" || PRE_REQUEST_ERROR.test(message))) {
    return new ChannelSendError(message, false, { cause: err });
  }
  return new ChannelSendError(message, true, { cause: err });
}

const errName = (err: unknown): string => (err instanceof Error ? err.name : typeof err);

/**
 * The Zalo channel, the only code that talks to zca-js.
 *
 * Id spaces: `msgId` everywhere (IncomingEvent.msgId, MessageRef.msgId, SentRef.msgId,
 * reaction.targetMsgId) is the global message id zca-js uses for `addReaction`, so a SentRef can be
 * reacted to and a reaction on our message carries the SentRef's msgId. `cliMsgId` is the client id.
 */
export class ZaloChannel implements Channel {
  private readonly store: SessionStore;
  private readonly cache: RawMessageCache;
  private readonly guard = new TakeoverGuard();
  private readonly factory: ZcaFactory;
  private api: ZcaApiLike | undefined;
  private ownId = "";
  private onEvent: ((e: IncomingEvent) => void) | undefined;
  private cancelRefresh: (() => void) | undefined;
  private state: ChannelStatus = { connected: false };
  private stopped = false;

  constructor(private readonly o: ZaloChannelOptions) {
    this.store = new SessionStore(o.sessionFile);
    this.cache = new RawMessageCache(o.clock);
    this.factory = o.zcaFactory ?? defaultFactory;
  }

  async start(onEvent: (e: IncomingEvent) => void): Promise<void> {
    this.onEvent = onEvent;
    this.stopped = false;
    const client = this.factory();
    const saved = this.store.load();
    if (saved !== undefined) {
      let api: ZcaApiLike | undefined;
      try {
        api = await client.login(saved);
      } catch (err) {
        this.o.log.warn({ errName: errName(err) }, "Saved Zalo session no longer works, falling back to QR sign-in");
      }
      if (api !== undefined) {
        await this.attach(api);
        return;
      }
    }
    this.setState({ connected: false, needsQr: true, reason: "waiting for QR sign-in" });
    // The QR flow can take minutes (a person must scan it), so it must not hold up the bot's start.
    void this.qrSignIn(client).catch((err: unknown) => {
      this.o.log.error({ errName: errName(err) }, "QR sign-in failed");
      // attach() has already recorded its own reason (the dev guard); do not hide it behind a generic one.
      if (this.state.reason !== DEV_PRODUCTION_REASON) this.setState({ connected: false, needsQr: true, reason: "QR sign-in failed" });
    });
  }

  /** Stops listening and the session refresh. Safe to call twice. */
  stop(): void {
    this.stopped = true;
    this.cancelRefresh?.();
    this.cancelRefresh = undefined;
    try {
      this.api?.listener.stop();
    } catch {
      // not started
    }
  }

  status(): ChannelStatus {
    return { ...this.state };
  }

  async send(msg: OutgoingMessage): Promise<SentRef> {
    if ((msg.images?.length ?? 0) > 0 || (msg.files?.length ?? 0) > 0) throw new NotSupportedError("Sending images or files");
    const api = this.api;
    if (api === undefined || !this.state.connected) throw new ChannelSendError("Zalo is not connected", false);
    if (msg.text === undefined || msg.text.length === 0) throw new ChannelSendError("Nothing to send", false);

    const content: MessageContent = { msg: msg.text };
    const quote = msg.quote === undefined ? undefined : this.quoteFor(msg.quote);
    if (quote !== undefined) content.quote = quote;
    if (msg.threadKind === "group" && (msg.mentionIds?.length ?? 0) > 0) {
      const withMentions = await this.withMentions(api, msg.text, msg.mentionIds ?? [], msg.threadId);
      content.msg = withMentions.msg;
      if (withMentions.mentions.length > 0) content.mentions = withMentions.mentions;
    }

    let res: Awaited<ReturnType<ZcaApiLike["sendMessage"]>>;
    try {
      res = await api.sendMessage(content, msg.threadId, msg.threadKind === "group" ? ThreadType.Group : ThreadType.User);
    } catch (err) {
      throw classifySendError(err);
    }
    if (res?.message === null || res?.message === undefined) throw new ChannelSendError("Zalo accepted the request but returned no message id", true);
    const msgId = String(res.message.msgId);
    const cliMsgId = await this.learnCliMsgId(msgId);
    return { msgId, ...(cliMsgId !== undefined ? { cliMsgId } : {}), at: this.o.clock.now() };
  }

  async react(ref: MessageRef, emoji: string): Promise<void> {
    const api = this.api;
    if (api === undefined || !this.state.connected) throw new ChannelSendError("Zalo is not connected", false);
    const cliMsgId = ref.cliMsgId.length > 0 ? ref.cliMsgId : this.cachedCliMsgId(ref.msgId);
    if (cliMsgId === undefined) throw new ChannelSendError("Unknown cliMsgId for this message, cannot react", false);
    try {
      await api.addReaction(emojiToIcon(emoji) as Reactions, {
        data: { msgId: ref.msgId, cliMsgId },
        threadId: ref.threadId,
        type: ref.threadKind === "group" ? ThreadType.Group : ThreadType.User,
      });
    } catch (err) {
      throw classifySendError(err);
    }
  }

  async listGroups(): Promise<GroupInfo[]> {
    const api = this.requireApi();
    const ids = Object.keys((await api.getAllGroups()).gridVerMap);
    const groups: GroupInfo[] = [];
    for (let i = 0; i < ids.length; i += GROUP_BATCH) {
      const { gridInfoMap } = await api.getGroupInfo(ids.slice(i, i + GROUP_BATCH));
      for (const g of Object.values(gridInfoMap)) {
        const members = memberList(g, this.ownId);
        groups.push({ id: g.groupId, name: g.name, memberCount: g.totalMember ?? members.length, memberIds: members.map((m) => m.id) });
      }
    }
    return groups;
  }

  async groupMembers(groupId: string): Promise<MemberInfo[]> {
    const info = (await this.requireApi().getGroupInfo(groupId)).gridInfoMap[groupId];
    return info === undefined ? [] : memberList(info, this.ownId);
  }

  downloadMedia(att: AttachmentRef): Promise<LocalFile> {
    return Promise.reject(new NotSupportedError(`Downloading ${att.kind} media`));
  }

  private requireApi(): ZcaApiLike {
    if (this.api === undefined) throw new Error("Zalo is not signed in");
    return this.api;
  }

  private setState(next: ChannelStatus): void {
    this.state = next;
    this.o.onStatus?.(this.status());
  }

  private async qrSignIn(client: ZcaClientLike): Promise<void> {
    const api = await client.loginQR({}, (e) => this.onQrEvent(e));
    if (this.stopped) return;
    await this.attach(api);
  }

  private onQrEvent(e: LoginQRCallbackEvent): void {
    switch (e.type) {
      case LoginQRCallbackEventType.QRCodeGenerated:
        this.o.onQr(Buffer.from(e.data.image.replace(/^data:image\/png;base64,/u, ""), "base64"));
        break;
      case LoginQRCallbackEventType.QRCodeExpired:
        e.actions.retry();
        break;
      case LoginQRCallbackEventType.QRCodeScanned:
        this.o.log.info({}, "QR scanned, waiting for confirmation on the phone");
        break;
      case LoginQRCallbackEventType.QRCodeDeclined:
        this.o.log.warn({}, "QR sign-in declined on the phone");
        e.actions.abort();
        break;
      case LoginQRCallbackEventType.GotLoginInfo:
        this.store.save({ imei: e.data.imei, userAgent: e.data.userAgent, cookie: e.data.cookie });
        break;
    }
  }

  /** Runs once per sign-in: the dev guard, the session file, the listener. */
  private async attach(api: ZcaApiLike): Promise<void> {
    const ownId = api.getOwnId();
    if (this.o.host === "dev" && this.o.productionAccountId !== undefined && ownId === this.o.productionAccountId && this.o.allowProductionInDev !== true) {
      this.setState({ connected: false, reason: DEV_PRODUCTION_REASON });
      this.o.log.error({}, DEV_PRODUCTION_REASON);
      throw new Error(DEV_PRODUCTION_REASON);
    }
    this.api = api;
    this.ownId = ownId;
    let name = ownId;
    try {
      const profile = (await api.fetchAccountInfo()).profile;
      name = profile.displayName || profile.zaloName || ownId;
    } catch (err) {
      this.o.log.warn({ errName: errName(err) }, "Could not read the Zalo account name");
    }
    this.saveSession(api);
    this.armRefresh();
    this.wire(api);
    this.setState({ connected: false, account: { id: ownId, name }, reason: "connecting" });
    api.listener.start({ retryOnClose: true });
  }

  private wire(api: ZcaApiLike): void {
    const l = api.listener;
    const ingest = (raw: unknown): void => this.ingest(raw);
    l.on("message", ingest);
    l.on("reaction", ingest);
    l.on("group_event", ingest);
    l.on("connected", () => {
      this.setState({ ...(this.state.account ? { account: this.state.account } : {}), connected: true, since: this.o.clock.now() });
    });
    l.on("disconnected", (code: number) => {
      if (this.guard.onClose(code, this.o.clock.now()) === "stop") this.haltForTakeover();
      else this.setState({ ...this.state, connected: false, reason: "reconnecting" });
    });
    l.on("closed", (code: number) => {
      if (TAKEOVER_CODES.includes(code)) this.haltForTakeover();
      else this.setState({ ...this.state, connected: false, reason: "connection closed" });
    });
    l.on("error", (err: unknown) => this.o.log.warn({ errName: errName(err) }, "Zalo listener error"));
  }

  private haltForTakeover(): void {
    this.stop();
    this.setState({ ...this.state, connected: false, reason: TAKEOVER_REASON });
    this.o.log.warn({}, "Another session took over the Zalo account twice within 10 minutes; listener stopped");
  }

  private ingest(raw: unknown): void {
    let event: IncomingEvent | null;
    try {
      event = normalizeZca(raw, this.ownId, { selfNames: this.o.selfNames });
    } catch (err) {
      this.o.log.warn({ errName: errName(err) }, "Could not read a Zalo payload");
      return;
    }
    if (event === null) return;
    if (event.kind === "message") this.cache.put(event.msgId, (raw as { data: unknown }).data);
    try {
      this.onEvent?.(event);
    } catch (err) {
      this.o.log.error({ errName: errName(err), msgId: event.msgId }, "Event handler threw");
    }
  }

  private saveSession(api: ZcaApiLike): void {
    try {
      const ctx = api.getContext();
      const cookie = api.getCookie().toJSON()?.cookies ?? [];
      this.store.save({ imei: ctx.imei, userAgent: ctx.userAgent, cookie });
    } catch (err) {
      this.o.log.warn({ errName: errName(err) }, "Could not save the Zalo session");
    }
  }

  private armRefresh(): void {
    this.cancelRefresh?.();
    const every = this.o.sessionRefreshMs ?? 30 * 60_000;
    const arm = (): void => {
      this.cancelRefresh = this.o.clock.setTimer(new Date(this.o.clock.now().getTime() + every), () => {
        if (this.api !== undefined && !this.stopped) this.saveSession(this.api);
        if (!this.stopped) arm();
      });
    };
    arm();
  }

  private cachedCliMsgId(msgId: string): string | undefined {
    const raw = this.cache.get(msgId);
    if (typeof raw !== "object" || raw === null) return undefined;
    const id = (raw as { cliMsgId?: unknown }).cliMsgId;
    return typeof id === "string" || typeof id === "number" ? String(id) : undefined;
  }

  /** Zalo's send reply has no cliMsgId; our own echo (selfListen) does. Waits briefly for it. */
  private async learnCliMsgId(msgId: string): Promise<string | undefined> {
    await this.cache.waitFor(msgId, this.o.echoWaitMs ?? 3000);
    return this.cachedCliMsgId(msgId);
  }

  private quoteFor(ref: MessageRef): SendMessageQuote | undefined {
    const raw = this.cache.get(ref.msgId);
    if (typeof raw !== "object" || raw === null) {
      this.o.log.warn({ msgId: ref.msgId }, "Quoted message is not in the cache, sending without a quote");
      return undefined;
    }
    const m = raw as Record<string, unknown>;
    return { content: m.content, msgType: m.msgType, propertyExt: m.propertyExt, uidFrom: m.uidFrom, msgId: m.msgId, cliMsgId: m.cliMsgId, ts: m.ts, ttl: m.ttl } as SendMessageQuote;
  }

  /** Zalo mentions are positions inside the text, so each "@Name" must be in the message: missing ones are prepended. */
  private async withMentions(api: ZcaApiLike, text: string, ids: string[], groupId: string): Promise<{ msg: string; mentions: { pos: number; uid: string; len: number }[] }> {
    let names: Map<string, string>;
    try {
      const info = (await api.getGroupInfo(groupId)).gridInfoMap[groupId];
      names = new Map((info?.currentMems ?? []).map((m) => [m.id, m.dName || m.zaloName || ""]));
    } catch (err) {
      this.o.log.warn({ errName: errName(err) }, "Could not look up names for mentions, sending without them");
      return { msg: text, mentions: [] };
    }
    const wanted = ids.flatMap((uid) => {
      const name = names.get(uid);
      return name ? [{ uid, token: `@${name}` }] : [];
    });
    const missing = wanted.filter((w) => !text.includes(w.token));
    const prefix = missing.length > 0 ? `${missing.map((w) => w.token).join(" ")} ` : "";
    const msg = prefix + text;
    const mentions = wanted.map((w) => ({ uid: w.uid, len: w.token.length, pos: msg.indexOf(w.token) }));
    if (wanted.length < ids.length) this.o.log.warn({ unknown: ids.length - wanted.length }, "Some mentioned members are not in the group");
    return { msg, mentions };
  }
}

function memberList(g: ZcaGroupInfo, ownId: string): MemberInfo[] {
  const byId = new Map<string, MemberInfo>();
  for (const m of g.currentMems ?? []) byId.set(m.id, { id: m.id, displayName: m.dName || m.zaloName || "", isSelf: m.id === ownId });
  const ids = [...(g.memberIds ?? []), ...(g.memVerList ?? []).map((v) => v.replace(/_\d+$/u, ""))];
  for (const id of ids) if (!byId.has(id)) byId.set(id, { id, displayName: "", isSelf: id === ownId });
  return [...byId.values()];
}

/** Compile-time proof that the real zca-js `API` satisfies the slice the channel (and its test stub) relies on. */
export const realApiFits = (api: API): ZcaApiLike => api;
