import { fixture } from "./fixtures.js";
import type { ZcaApiLike, ZcaClientLike, ZcaFactory, ZcaGroupInfo } from "./zalo-channel.js";

type Listener = (...args: unknown[]) => void;

export const STUB_OWN_ID = "9000000";

/** A stand-in for zca-js's `Zalo` class and `api`. Nothing here touches the network. */
export class StubZca {
  readonly calls = { login: 0, loginQR: 0, sendMessage: [] as unknown[][], addReaction: [] as unknown[][], getGroupInfo: [] as unknown[], listenerStart: 0, listenerStop: 0 };
  readonly listeners = new Map<string, Listener[]>();
  nextMsgId = 70001000;
  /** True: every send is echoed back as the account's own message (selfListen), before sendMessage resolves. */
  echo = true;
  loginError: unknown;
  ownId = STUB_OWN_ID;
  sendImpl: ((content: unknown, threadId: string, type: number) => Promise<{ message: { msgId: number } | null }>) | undefined;
  reactImpl: (() => Promise<unknown>) | undefined;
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
      start: () => {
        this.calls.listenerStart++;
        queueMicrotask(() => this.emit("connected"));
      },
      stop: () => {
        this.calls.listenerStop++;
      },
    },
    sendMessage: async (content, threadId, type) => {
      this.calls.sendMessage.push([content, threadId, type]);
      const res = this.sendImpl ? await this.sendImpl(content, threadId, type ?? 0) : { message: { msgId: this.nextMsgId++ } };
      if (this.echo && res.message) this.emit("message", this.echoOf(content, threadId, type ?? 0, res.message.msgId));
      return res;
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
    getOwnId: () => this.ownId,
    fetchAccountInfo: () => Promise.resolve({ profile: { displayName: "Linglot Bot" } }),
    getCookie: () => ({ toJSON: () => ({ cookies: [{ key: "zpsid", value: "stub-cookie" }] }) }),
    getContext: () => ({ imei: "stub-imei", userAgent: "stub-ua" }),
  };

  readonly factory: ZcaFactory = (): ZcaClientLike => ({
    login: () => {
      this.calls.login++;
      return this.loginError !== undefined ? Promise.reject(this.loginError as Error) : Promise.resolve(this.api);
    },
    loginQR: async (_opts, callback) => {
      this.calls.loginQR++;
      await this.qrScript(callback as (e: unknown) => unknown);
      return this.api;
    },
  });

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
