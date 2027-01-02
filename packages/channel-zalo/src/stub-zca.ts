import { ZaloApiError } from "zca-js";
import { fixture } from "./fixtures.js";
import type { ZcaApiLike, ZcaClientLike, ZcaFactory, ZcaGroupInfo } from "./zalo-channel.js";

type Listener = (...args: unknown[]) => void;

export const STUB_OWN_ID = "9000000";

/** A stand-in for zca-js's `Zalo` class and `api`. Nothing here touches the network. */
export class StubZca {
  readonly calls = { recent: [] as string[], login: 0, loginQR: 0, sendMessage: [] as unknown[][], addReaction: [] as unknown[][], undo: [] as unknown[][], notes: [] as unknown[][], typing: [] as unknown[][], getGroupInfo: [] as unknown[], listenerStart: 0, listenerStartOpts: [] as unknown[], listenerStop: 0 };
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
  /** Extensions Zalo refuses to carry (its `restricted_ext_file` setting). */
  restrictedExt = ["exe", "bat", "cmd"];
  /** The most files one message may carry (its `max_file` setting). */
  maxFile = 20;
  /** Replaces the upload step: a file upload really waits for an event on the socket, so tests hold or lose it here. */
  uploadImpl: ((sources: { filename?: string }[]) => Promise<void>) | undefined;
  readonly uploads: string[][] = [];
  /** What Zalo was asked to show, in order: the text of a message, or the names of its pictures and files. */
  readonly posted: (string | string[])[] = [];
  /** The notes of the groups, as Zalo lists them. */
  readonly notes: { groupId: string; id: string; creatorId: string; createTime: number; params: { title: string } }[] = [];
  /** What becomes of a request about a note: before it takes effect (Zalo says no, the line breaks) and after (the answer gets lost), and of one for the list. */
  noteImpl: { before?: (what: "create" | "edit") => Promise<void>; after?: () => Promise<void>; list?: () => Promise<void> } = {};
  reactImpl: (() => Promise<unknown>) | undefined;
  typingImpl: (() => Promise<unknown>) | undefined;
  /** What loginQR's callback does: emits these events in order, then resolves. */
  qrScript: (cb: (e: unknown) => unknown) => Promise<void> = async () => {};
  /** Pages of older group messages, by the message id they start before ("" is the newest). */
  oldPages: Record<string, Awaited<ReturnType<ZcaApiLike["getCloudMessage"]>>> = {};
  /** What the open socket gives when asked for old messages or hearts, by event and thread type (0 direct, 1 group). None: no answer comes. */
  readonly recent = new Map<string, unknown[]>();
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
      requestOldMessages: (type) => this.answer("old_messages", type),
      requestOldReactions: (type) => this.answer("old_reactions", type),
    },
    // Like zca-js: checks the sources, then (for a file) waits for the socket's confirmation; nothing is posted yet.
    uploadAttachment: async (...args: never[]) => {
      const sources = (args[0] as { filename?: string }[] | undefined) ?? [];
      if (sources.length > this.maxFile) throw new ZaloApiError(`Exceed maximum file of ${this.maxFile}`);
      for (const s of sources) {
        const ext = (s.filename ?? "").split(".").pop()?.toLowerCase() ?? "";
        if (this.restrictedExt.includes(ext)) throw new ZaloApiError(`File extension "${ext}" is not allowed`);
      }
      this.uploads.push(sources.map((s) => s.filename ?? ""));
      if (this.uploadImpl) await this.uploadImpl(sources);
      return sources;
    },
    sendMessage: async (content, threadId, type) => {
      this.calls.sendMessage.push([content, threadId, type]);
      // Like zca-js: any attachment is uploaded through the api's own uploadAttachment before anything is posted.
      const attachments = (content as { attachments?: unknown[] }).attachments;
      if (attachments && attachments.length > 0) await (this.api.uploadAttachment as (a: unknown[], t: string, ty: number) => Promise<unknown>)(attachments, threadId, type ?? 0);
      this.posted.push(attachments ? attachments.map((a) => (a as { filename: string }).filename) : (content as { msg: string }).msg);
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
    undo: (payload, threadId, type) => {
      this.calls.undo.push([payload, threadId, type]);
      return Promise.resolve({ status: 0 });
    },
    createNote: async (note, groupId) => {
      this.calls.notes.push(["create", note, groupId]);
      await this.noteImpl.before?.("create");
      const made = { groupId, id: String(this.nextMsgId++), creatorId: this.ownId, createTime: Date.now(), params: { title: note.title } };
      this.notes.push(made);
      await this.noteImpl.after?.();
      return made;
    },
    editNote: async (note, groupId) => {
      this.calls.notes.push(["edit", note, groupId]);
      await this.noteImpl.before?.("edit");
      const there = this.notes.find((n) => n.groupId === groupId && n.id === note.topicId);
      if (there === undefined) throw new ZaloApiError("Topic does not exist", -2000);
      there.params = { title: note.title };
      await this.noteImpl.after?.();
      return there;
    },
    getListBoard: async (page, groupId) => {
      this.calls.notes.push(["list", page, groupId]);
      await this.noteImpl.list?.();
      return { items: [{ boardType: 3, data: { poll_id: 1 } }, ...this.notes.filter((n) => n.groupId === groupId).map((data) => ({ boardType: 1, data }))] };
    },
    removeReminder: (id, groupId, type) => {
      this.calls.notes.push(["remove", id, groupId, type]);
      const at = this.notes.findIndex((n) => n.groupId === groupId && n.id === id);
      if (at === -1) return Promise.reject(new ZaloApiError("Topic does not exist", -2000));
      this.notes.splice(at, 1);
      return Promise.resolve("");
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
    getCloudMessage: (_id, before) => {
      const page = this.oldPages[before ?? ""];
      if (page === undefined) return Promise.reject(new ZaloApiError("Stop retry", -69));
      return Promise.resolve(page);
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

  private answer(event: string, type: number): void {
    this.calls.recent.push(`${event} ${type}`);
    const raws = this.recent.get(`${event} ${type}`);
    if (raws !== undefined) queueMicrotask(() => this.emit(event, raws));
  }

  private echoOf(content: { msg: string }, threadId: string, type: number, msgId: number): unknown {
    const own = fixture<{ type: number; threadId: string; data: Record<string, unknown> }>("group-own-echo");
    own.type = type;
    own.threadId = threadId;
    own.data = { ...own.data, msgId: String(msgId), cliMsgId: String(msgId + 10_000_000), content: content.msg, idTo: threadId };
    return own;
  }
}
