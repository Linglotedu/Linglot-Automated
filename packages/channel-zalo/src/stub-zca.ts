import { fixture } from "./fixtures.js";
import type { ZcaApiLike, ZcaClientLike, ZcaFactory, ZcaGroupInfo } from "./zalo-channel.js";

type Listener = (...args: unknown[]) => void;

export const STUB_OWN_ID = "9000000";

/** A stand-in for zca-js's `Zalo` class and `api`. Nothing here touches the network. */
export class StubZca {
  readonly calls = { login: 0, loginQR: 0, sendMessage: [] as unknown[][], addReaction: [] as unknown[][], typing: [] as unknown[][], getGroupInfo: [] as unknown[], listenerStart: 0, listenerStartOpts: [] as unknown[], listenerStop: 0 };
  readonly listeners = new Map<string, Listener[]>();
  nextMsgId = 70001000;
  /** True: every send is echoed back as the account's own message (selfListen), before sendMessage resolves. */
  echo = true;
  loginError: unknown;
  /** While set, login() waits for it before answering (a slow or hanging network). */
  loginHold: Promise<void> | undefined;
  socketOpen = false;
  connectOnStart = true;
  private retryOnClose = false;
  ownId = STUB_OWN_ID;
  /** Names `getGroupMembersInfo` returns, by member ID. */
  memberProfiles: Record<string, { displayName?: string; zaloName?: string }> = {};
  sendImpl: ((content: unknown, threadId: string, type: number) => Promise<{ message: { msgId: number } | null; attachment?: { msgId: number }[] }>) | undefined;
  reactImpl: (() => Promise<unknown>) | undefined;
  typingImpl: (() => Promise<unknown>) | undefined;
  /** What loginQR's callback does: emits these events in order, then resolves. */
  qrScript: (cb: (e: unknown) => unknown) => Promise<void> = async () => {};
  groupInfo = fixture<{ gridInfoMap: Record<string, ZcaGroupInfo> }>("group-info");

  readonly api: ZcaApiLike = {
    listener: {
      on: (event, cb) => {
        const list = this.listeners.get(event) ?? [];
        list.push(cb as unknown as Listener);
        this.listeners.set(event, list);
      },
      // Like zca-js: a second start() while a socket exists throws.
      start: (opts) => {
        if (this.socketOpen) throw new Error("Already started");
        this.socketOpen = true;
        this.retryOnClose = opts?.retryOnClose === true;
        this.calls.listenerStart++;
        this.calls.listenerStartOpts.push(opts);
        if (this.connectOnStart) queueMicrotask(() => this.emit("connected"));
      },
      // Like zca-js: only effective while a socket exists (after a close it is a no-op).
      stop: () => {
        this.calls.listenerStop++;
        this.socketOpen = false;
      },
    },
    sendMessage: async (content, threadId, type) => {
      this.calls.sendMessage.push([content, threadId, type]);
      const res = this.sendImpl ? await this.sendImpl(content, threadId, type ?? 0) : { message: { msgId: this.nextMsgId++ }, attachment: [] };
      if (this.echo && res.message) this.emit("message", this.echoOf(content, threadId, type ?? 0, res.message.msgId));
      // Like Zalo: every picture comes back as its own message of the account.
      if (this.echo) for (const m of res.attachment ?? []) this.emit("message", this.echoOf({ msg: "" }, threadId, type ?? 0, m.msgId));
      return res;
    },
    sendTypingEvent: (threadId, type, destType) => {
      this.calls.typing.push([threadId, type, destType]);
      return this.typingImpl ? this.typingImpl() : Promise.resolve({ status: 0 });
    },
    addReaction: async (icon, dest) => {
      this.calls.addReaction.push([icon, dest]);
      return this.reactImpl ? this.reactImpl() : { msgIds: [1] };
    },
    getAllGroups: () => Promise.resolve({ gridVerMap: Object.fromEntries(Object.keys(this.groupInfo.gridInfoMap).map((id) => [id, "1"])) }),
    getGroupInfo: (ids) => {
      this.calls.getGroupInfo.push(ids);
      const wanted = Array.isArray(ids) ? ids : [ids];
      return Promise.resolve({ gridInfoMap: Object.fromEntries(wanted.filter((id) => id in this.groupInfo.gridInfoMap).map((id) => [id, this.groupInfo.gridInfoMap[id] as ZcaGroupInfo])) });
    },
    getGroupMembersInfo: (ids) => {
      const wanted = Array.isArray(ids) ? ids : [ids];
      return Promise.resolve({ profiles: Object.fromEntries(wanted.filter((id) => id in this.memberProfiles).map((id) => [`${id}_0`, { id, ...this.memberProfiles[id] }])) });
    },
    getOwnId: () => this.ownId,
    fetchAccountInfo: () => Promise.resolve({ profile: { displayName: "Linglot Bot" } }),
    getCookie: () => ({ toJSON: () => ({ cookies: [{ key: "zpsid", value: "stub-cookie" }] }) }),
    getContext: () => ({ imei: "stub-imei", userAgent: "stub-ua" }),
  };

  readonly factory: ZcaFactory = (): ZcaClientLike => ({
    login: async () => {
      this.calls.login++;
      if (this.loginHold) await this.loginHold;
      if (this.loginError !== undefined) throw this.loginError as Error;
      return this.api;
    },
    loginQR: async (_opts, callback) => {
      this.calls.loginQR++;
      await this.qrScript(callback as (e: unknown) => unknown);
      return this.api;
    },
  });

  /**
   * The socket closes with `code`, as zca-js's ws.onclose does: reset first (so stop() from a handler is a
   * no-op), then "disconnected", then either its own scheduled restart (retryOnClose) or "closed".
   */
  drop(code: number): void {
    this.socketOpen = false;
    this.emit("disconnected", code, "");
    if (this.retryOnClose) setTimeout(() => this.api.listener.start({ retryOnClose: true }), 0);
    else this.emit("closed", code, "");
  }

  emit(event: string, ...args: unknown[]): void {
    for (const fn of this.listeners.get(event) ?? []) fn(...args);
  }

  private echoOf(content: { msg: string }, threadId: string, type: number, msgId: number): unknown {
    const own = fixture<{ type: number; threadId: string; data: Record<string, unknown> }>("group-own-echo");
    own.type = type;
    own.threadId = threadId;
    own.data = { ...own.data, msgId: String(msgId), cliMsgId: String(msgId + 10_000_000), content: content.msg, idTo: threadId };
    return own;
  }
}
