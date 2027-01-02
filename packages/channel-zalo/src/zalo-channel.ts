import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import {
  type OldMessagesPage,
  ChannelSendError,
  type AttachmentRef,
  type Channel,
  type ChannelStatus,
  type Clock,
  type GroupInfo,
  type IncomingEvent,
  type DownloadedMedia,
  MAX_MEDIA_BYTES,
  type MemberInfo,
  type MessageRef,
  type OutgoingMessage,
  type Pin,
  type RecentEvents,
  type SentRef,
  CHANNEL_REASONS,
  noteId,
  noteOf,
  NOT_PINNED,
  SignInRefusedError,
  type SignInLimit,
  type SignInState,
  TakeoverGuard,
  TAKEOVER_REASON,
} from "@linglot/core";
import { BoardType, DestType, LoginQRCallbackEventType, ThreadType, Zalo, ZaloApiError, type API, type LoginQRCallbackEvent, type MessageContent, type Reactions, type SendMessageQuote } from "zca-js";
import { downloadMedia, type DownloadOptions } from "./download.js";
import { imageSize } from "./image-size.js";
import { LoginGate } from "./login-gate.js";
import { normalizeZca } from "./normalize.js";
import { RawMessageCache } from "./raw-cache.js";
import { emojiToIcon } from "./reactions.js";
import { SessionStore, type SavedSession } from "./session.js";

/** The slice of zca-js's `API` the channel uses. Tests pass a stub of this shape; production passes the real one. */
export type ZcaApiLike = {
  listener: {
    on(event: string, cb: (...args: never[]) => void): unknown;
    start(opts?: { retryOnClose?: boolean }): void;
    stop(): void;
    /** Asks over the open socket; the answer is the event "old_messages". */
    requestOldMessages(type: ThreadType): void;
    /** As above: "old_reactions". */
    requestOldReactions(type: ThreadType): void;
  };
  sendMessage(content: MessageContent, threadId: string, type?: ThreadType): Promise<{ message: { msgId: number | string } | null; attachment?: { msgId: number | string }[] }>;
  /** zca-js's own upload step, which `sendMessage` calls first for every attachment; the channel wraps it to see how far a send got. */
  uploadAttachment: (...args: never[]) => Promise<unknown>;
  sendTypingEvent(threadId: string, type?: ThreadType, destType?: DestType): Promise<unknown>;
  addReaction(icon: Reactions, dest: { data: { msgId: string; cliMsgId: string }; threadId: string; type: ThreadType }): Promise<unknown>;
  undo(payload: { msgId: string; cliMsgId: string }, threadId: string, type?: ThreadType): Promise<unknown>;
  createNote(note: { title: string; pinAct?: boolean }, groupId: string): Promise<{ id?: string } | null | undefined>;
  editNote(note: { title: string; topicId: string; pinAct?: boolean }, groupId: string): Promise<{ id?: string } | null | undefined>;
  /** Notes, polls and pinned messages of a group. */
  getListBoard(page: { page?: number; count?: number }, groupId: string): Promise<{ items: { boardType: number; data: unknown }[] }>;
  /** To Zalo a note is a reminder without a time: both are made, and taken away, by the same requests. */
  removeReminder(id: string, threadId: string, type?: ThreadType): Promise<unknown>;
  getAllGroups(): Promise<{ gridVerMap: Record<string, string> }>;
  getGroupInfo(ids: string | string[]): Promise<{ gridInfoMap: Record<string, ZcaGroupInfo> }>;
  getGroupMembersInfo(ids: string | string[]): Promise<{ profiles: Record<string, { id?: string; displayName?: string; zaloName?: string }> }>;
  getCloudMessage(groupId: string, lastMsgId?: string, options?: { isOld?: boolean }): Promise<{ groupMsgs: unknown[]; lastMsgId: string; hasMore: number; isOld: number }>;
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
  /** Truthy when Zalo returned only part of a large group's member list. */
  hasMoreMember?: number;
};

/** A note in a group's list. */
type ZcaNote = { id: string; creatorId?: string; createTime?: number; params?: { title?: string } };

export type ZcaClientLike = {
  login(session: SavedSession): Promise<ZcaApiLike>;
  loginQR(opts: { qrPath?: string }, callback: (e: LoginQRCallbackEvent) => unknown): Promise<ZcaApiLike>;
};

export type ZcaFactory = () => ZcaClientLike;

/** selfListen is on so the bot sees posts a person types on the account (the core matches them against the outbox). */
const defaultFactory: ZcaFactory = () => new Zalo({ selfListen: true, logging: false }) as unknown as ZcaClientLike;

type ChannelLog = {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
};

export type ZaloChannelOptions = DownloadOptions & {
  sessionFile: string;
  selfNames: string[];
  /** Receives the QR code as PNG bytes. The channel never opens or displays it. */
  onQr: (png: Buffer) => void;
  clock: Clock;
  log: ChannelLog;
  zcaFactory?: ZcaFactory;
  productionAccountId?: string;
  host: "linux-docker" | "dev";
  allowProductionInDev?: boolean;
  /** Called with every status change (sign-in, connect, drop, takeover stop). */
  onStatus?: (s: ChannelStatus) => void;
  /** How long send() waits for Zalo to echo our own message, which carries the cliMsgId reactions need. */
  echoWaitMs?: number;
  /** Counts fresh QR sign-ins across restarts (shared with the admin page); without it there is no limit. */
  signInLimit?: SignInLimit;
  /** Limits the button's saved-session tries (one per 2 minutes, across restarts); without it there is no limit. */
  sessionTryLimit?: SignInLimit;
  /**
   * Whether Zalo answers at all (default: a HEAD request to chat.zalo.me, 5 s). A saved-session login that fails
   * while Zalo answers is a refused session (a QR is needed); only when Zalo does not answer is it "offline".
   */
  isZaloReachable?: () => Promise<boolean>;
  /** How often the session file is rewritten. Default 30 minutes. */
  sessionRefreshMs?: number;
  /** How long the upload of one message's pictures and files may take before the send is given up. Default 45 seconds, 90 with files. */
  uploadTimeoutMs?: number;
};

const DEV_PRODUCTION_REASON = CHANNEL_REASONS.devProduction;
export { TAKEOVER_REASON };

const GROUP_BATCH = 50;
/** Zalo's answer when a group has nothing older to show. */
const NO_OLDER_MESSAGES = -69;
/** Reconnect waits after a drop; the last one repeats. */
const RECONNECT_DELAYS_MS: readonly number[] = [5_000, 30_000, 120_000, 300_000];
const MAX_QR_EXPIRIES = 10;
/** Failed reconnects in a row (5 s, 30 s, 2 min, then 5 min each: about 20 minutes) before the channel slows down to `SLOW_RETRY_MS`. */
const MAX_RECONNECTS = 6;
/** A saved-session login with no answer for this long counts as offline. */
export const SESSION_LOGIN_TIMEOUT_MS = 60_000;

type LoginOutcome = "ok" | "offline" | "refused" | "none";

/** A saved-session login that did not answer in time. */
export class LoginTimeoutError extends Error {
  constructor() {
    super("Zalo login timed out");
    this.name = "LoginTimeoutError";
  }
}

/**
 * Zalo's own "no" to a saved session (zca-js `loginCookie`): the session is refused or incomplete. Everything else
 * (fetch failures, DNS, timeouts, HTTP errors, anything unknown) is treated as "offline": try again later, never a QR.
 */
const REFUSED_LOGIN = /^(Đăng nhập thất bại|Khởi tạo ngữ cảnh thất bại|Missing required params)/u;

/** A failed saved-session login with no answer from Zalo either: offline. Any HTTP answer means Zalo is reachable. */
const defaultZaloReachable = async (): Promise<boolean> => {
  try {
    await fetch("https://chat.zalo.me/", { method: "HEAD", signal: AbortSignal.timeout(5_000) });
    return true;
  } catch {
    return false;
  }
};

/**
 * zca-js's own words for an HTTP error status from Zalo's login servers (wpa.chat.zalo.me): "Failed to fetch login
 * info: <status text>" comes only from a non-OK status; "Failed to fetch server info: <status text>" also from an OK
 * answer without data, so only a server-side or busy status text (or none, as over HTTP/2) counts there. Such an error
 * is Zalo's servers having trouble, not a refused session, and must never be turned into "refused" by the probe
 * (which asks a different host).
 */
const LOGIN_HTTP_STATUS = /^Failed to fetch (login info: |server info: (|Internal Server Error|Not Implemented|Bad Gateway|Service Unavailable|Gateway Timeout|Too Many Requests|Request Timeout)$)/u;

/** True when the login failed on an HTTP error status of Zalo's servers: offline, retry later, never a QR. */
export function isLoginHttpStatusError(err: unknown): boolean {
  return err instanceof ZaloApiError && typeof err.code !== "number" && LOGIN_HTTP_STATUS.test(err.message);
}

/** How long attach() waits for the account name before going on without it. */
const ACCOUNT_INFO_TIMEOUT_MS = 30_000;
const RECENT_TIMEOUT_MS = 15_000;
/** How long Zalo may take over a note, or over the list of them; everything else he has to say waits meanwhile. */
const NOTE_TIMEOUT_MS = 20_000;
/** How many notes are asked for when one is looked for. */
const NOTES_LISTED = 50;
/** Zalo's clock and this one may be so far apart. */
const CLOCKS_APART_MS = 5 * 60_000;

export function classifyLoginError(err: unknown): "offline" | "refused" {
  if (err instanceof ZaloApiError && (REFUSED_LOGIN.test(err.message) || typeof err.code === "number")) return "refused";
  return "offline";
}

/** In an end state, how often the saved session is tried again (never a QR). */
export const SLOW_RETRY_MS = 20 * 60_000;
/** Without a network (a PC that just started), the first tries come sooner than that. */
export const OFFLINE_RETRY_MS: readonly number[] = [60_000, 2 * 60_000, 5 * 60_000];
/** A QR flow that reports nothing for this long is stuck: it is aborted and counts as failed. */
export const QR_SILENCE_MS = 3 * 60_000;
const QR_EXPIRED_REASON = CHANNEL_REASONS.qrExpired;

const PRE_REQUEST_ERROR = /^(Missing|Invalid|Failed to encrypt|Exceed|Thread type|File .* size exceed|This kind of)/u;

/**
 * Network failures that happen before a connection exists (no DNS answer, refused, unreachable, connect timeout):
 * the request never left this computer. A reset or a timeout after connecting is not here: that request may have
 * reached Zalo.
 */
/** Errors that can only happen before a connection exists: nothing can have reached Zalo. */
const NOT_CONNECTED_CODES = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "UND_ERR_CONNECT_TIMEOUT"]);
/**
 * Route errors that also surface on an open socket after the request was written (a read or write timing out on an
 * unreachable route). They prove nothing was sent only when the failing call was the connect or the name lookup.
 */
const ROUTE_CODES = new Set(["ENETUNREACH", "EHOSTUNREACH", "ENETDOWN", "EHOSTDOWN"]);
const CONNECT_SYSCALLS = new Set(["connect", "getaddrinfo"]);

/** True when `err` or one of its causes (undici nests the real error) is a failure to connect at all. */
function neverConnected(err: unknown): boolean {
  let e: unknown = err;
  for (let depth = 0; depth < 5 && typeof e === "object" && e !== null; depth++) {
    const { code, syscall } = e as { code?: unknown; syscall?: unknown };
    if (typeof code === "string" && NOT_CONNECTED_CODES.has(code)) return true;
    if (typeof code === "string" && ROUTE_CODES.has(code) && typeof syscall === "string" && CONNECT_SYSCALLS.has(syscall)) return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

/** Maps a zca-js failure to the outbox's retry rule: only errors raised before anything left may be retried. */
export function classifySendError(err: unknown): ChannelSendError {
  if (err instanceof ChannelSendError) return err;
  const message = err instanceof Error ? err.message : String(err);
  // Nothing left this computer: the outbox may try again (no duplicate is possible).
  if (neverConnected(err)) return new ChannelSendError(message, false, { cause: err });
  if (err instanceof ZaloApiError && (typeof err.code === "number" || PRE_REQUEST_ERROR.test(message))) {
    // A numeric code is Zalo's own answer: nothing was sent, and it may be a refusal of the account itself.
    return new ChannelSendError(message, false, { cause: err, refused: typeof err.code === "number" });
  }
  return new ChannelSendError(message, true, { cause: err });
}

/** One picture as zca-js takes it, read and measured before anything is sent: a bad file never leaves half a message out. */
async function imageSource(path: string): Promise<{ data: Buffer; filename: `${string}.${string}`; metadata: { totalSize: number; width: number; height: number } }> {
  const ext = extname(path).slice(1).toLowerCase();
  if (!IMAGE_EXTENSIONS.has(ext)) throw new ChannelSendError(`Not a picture that can be sent: .${ext}`, false);
  let data: Buffer;
  try {
    data = await readFile(path);
  } catch (err) {
    throw new ChannelSendError(`The picture cannot be read (${(err as NodeJS.ErrnoException).code ?? "error"})`, false, { cause: err });
  }
  const size = imageSize(data);
  if (size === undefined) throw new ChannelSendError("The picture's header cannot be read", false);
  if (data.length > MAX_MEDIA_BYTES) throw new ChannelSendError("The picture is too large to send", false);
  return { data, filename: `${basename(path, extname(path))}.${ext}`, metadata: { totalSize: data.length, ...size } };
}
const IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp"]);
/** The largest file the channel reads for sending; Zalo's own limit (its settings) is checked by zca-js and may be lower. */
const MAX_SEND_FILE_BYTES = 100 * 1024 * 1024;
/** Everything else he has to say waits while something is uploaded. */
const PICTURES_TIMEOUT_MS = 45_000;
const FILES_TIMEOUT_MS = 90_000;

/** One file (PDF, Word, Excel, PowerPoint, text, zip, audio) as zca-js takes it, under its original name. Whether Zalo allows the extension is zca-js's check, made before it uploads anything. */
async function fileSource(path: string): Promise<{ data: Buffer; filename: `${string}.${string}`; metadata: { totalSize: number } }> {
  const ext = extname(path).slice(1).toLowerCase();
  if (ext.length === 0) throw new ChannelSendError("The file has no extension Zalo can send", false);
  let data: Buffer;
  try {
    data = await readFile(path);
  } catch (err) {
    throw new ChannelSendError(`The file cannot be read (${(err as NodeJS.ErrnoException).code ?? "error"})`, false, { cause: err });
  }
  if (data.length === 0) throw new ChannelSendError("The file is empty", false);
  if (data.length > MAX_SEND_FILE_BYTES) throw new ChannelSendError("The file is too large to send", false);
  return { data, filename: `${basename(path, extname(path))}.${ext}`, metadata: { totalSize: data.length } };
}

/** Raised inside the upload wrapper when Zalo never confirms the upload; the upload is the step before anything is sent. */
class UploadTimeoutError extends Error {
  constructor() {
    super("Zalo did not confirm the upload in time");
    this.name = "UploadTimeoutError";
  }
}

/** What one attachment send has done so far: the upload step has begun, and whether it finished; how long it may take, and what is posted right after it. */
type UploadProbe = { started: boolean; finished: boolean; limitMs: number; then: () => Promise<void> };

const errName = (err: unknown): string => (err instanceof Error ? err.name : typeof err);

/**
 * The Zalo channel, the only code that talks to zca-js.
 *
 * Id spaces: `msgId` everywhere (IncomingEvent.msgId, MessageRef.msgId, SentRef.msgId,
 * reaction.targetMsgId) is the global message id zca-js uses for `addReaction`, so a SentRef can be
 * reacted to and a reaction on our message carries the SentRef's msgId. `cliMsgId` is the client id. A note has neither (`noteId`).
 */
export class ZaloChannel implements Channel {
  private readonly store: SessionStore;
  private readonly cache: RawMessageCache;
  private guard = new TakeoverGuard();
  private readonly factory: ZcaFactory;
  private api: ZcaApiLike | undefined;
  private ownId = "";
  private onEvent: ((e: IncomingEvent) => void) | undefined;
  private cancelRefresh: (() => void) | undefined;
  private state: ChannelStatus = { connected: false };
  private stopped = false;
  /** Bumped on every sign-in so handlers of an older listener go quiet. */
  private generation = 0;
  private cancelReconnect: (() => void) | undefined;
  private reconnectAttempts = 0;
  private qrExpiries = 0;
  /** Bumped by every QR flow; only the newest one may show codes or sign in. */
  private qrAttempt = 0;
  /** A QR flow is running (a code is or will be shown). */
  private qrLive = false;
  /** Aborts the running QR flow (from its latest event). */
  private qrAbort: (() => void) | undefined;
  private cancelQrWait: (() => void) | undefined;
  private cancelSlowRetry: (() => void) | undefined;
  /** Early tries already made while offline since the start (`OFFLINE_RETRY_MS`). */
  private offlineTries = 0;
  /** Bumped by every stop() (and so every start and sign-in): a saved-session try that outlives it changes nothing. */
  private epoch = 0;
  /** At most one zca-js login of any kind at a time; freed only when zca-js settles it. */
  private readonly gate: LoginGate;
  /** Why the last saved-session login failed: only "offline" is worth a background retry. */
  private lastSessionError: "offline" | "refused" | undefined;
  /** Aborts a QR flow that has been silent for `QR_SILENCE_MS`. */
  private cancelQrWatch: (() => void) | undefined;
  private readonly statusListeners = new Set<(s: ChannelStatus) => void>();

  constructor(private readonly o: ZaloChannelOptions) {
    this.gate = new LoginGate(o.clock, () => this.loginStuck());
    this.store = new SessionStore(o.sessionFile);
    this.cache = new RawMessageCache(o.clock);
    this.factory = o.zcaFactory ?? defaultFactory;
  }

  async start(onEvent: (e: IncomingEvent) => void): Promise<void> {
    this.onEvent = onEvent;
    this.stop(); // a second start() must not leave two listeners or timers behind
    this.stopped = false;
    this.guard = new TakeoverGuard();
    this.reconnectAttempts = 0;
    this.qrExpiries = 0;
    this.api = undefined;
    // Also after a stop, which leaves the state as it was: a new start is a new connection.
    this.setState({ ...(this.state.account ? { account: this.state.account } : {}), connected: false, reason: CHANNEL_REASONS.connecting });
    // An earlier login (before a stop) may still be running: never a second one beside it. Wait for it; if it
    // signs in meanwhile, that sign-in counts.
    if (this.gate.busy) {
      const epoch = this.epoch;
      await this.gate.whenFree();
      if (epoch !== this.epoch || this.stopped || this.state.connected) return;
    }
    // The saved session first. A boot during an outage waits for the network (slow retry), never a QR.
    const outcome = await this.trySavedSession();
    if (outcome === "ok" || outcome === "stale") return;
    if (outcome === "offline" || outcome === "busy") return this.waitForNetwork();
    this.beginQr(this.factory());
  }

  /**
   * "allowed" only in an end state: a takeover stop, expired or failed QR codes, the dev guard, given-up reconnects,
   * offline, or a needed QR with no flow running. Never while any login runs (the gate); a live QR code is to be
   * scanned; and a saved-session try from the button is allowed once per 2 minutes.
   */
  signInAgainState(): SignInState {
    if (this.onEvent === undefined) return "not-started";
    if (this.state.connected) return "connected";
    if (this.state.reason === CHANNEL_REASONS.reconnecting) return "reconnecting";
    if (this.qrLive) return "qr-live";
    if (this.gate.busy || this.state.reason === CHANNEL_REASONS.connecting) return "signing-in";
    if (this.o.sessionTryLimit?.state().nextAt && this.store.load() !== undefined) return "too-soon";
    return "allowed";
  }

  /**
   * "Đăng nhập lại": first the saved session (no QR; at most one try per 2 minutes). Without a network it waits for
   * the network (slow retry) and starts no QR. Only when Zalo refuses the session (or there is none) does it start
   * a fresh QR sign-in, which the sign-in limit counts.
   */
  async signInAgain(): Promise<void> {
    const st = this.signInAgainState();
    if (st !== "allowed") throw new SignInRefusedError(st);
    this.o.log.info({ previous: this.state.reason ?? "none" }, "Sign-in again requested from the admin page");
    this.stop();
    this.stopped = false;
    this.guard = new TakeoverGuard();
    this.reconnectAttempts = 0;
    this.qrExpiries = 0;
    this.api = undefined;
    if (this.store.load() !== undefined) this.o.sessionTryLimit?.record();
    const outcome = await this.trySavedSession();
    if (outcome === "busy") throw new SignInRefusedError("signing-in");
    if (outcome === "ok" || outcome === "stale") return;
    if (outcome === "offline") return this.waitForNetwork();
    this.beginQr(this.factory());
  }

  /** "Quét mã QR mới" is allowed when not connected, no QR code is live and no login runs (the gate). */
  qrSignInState(): SignInState {
    if (this.onEvent === undefined) return "not-started";
    if (this.state.connected) return "connected";
    if (this.qrLive) return "qr-live";
    if (this.gate.busy || this.state.reason === CHANNEL_REASONS.connecting) return "signing-in";
    return "allowed";
  }

  /** No network: the `offline` state (the buttons stay offered) and the slow saved-session retry. */
  private waitForNetwork(): void {
    this.o.log.warn({}, "Zalo is not reachable; retrying with the saved session every 20 minutes");
    this.setState({ ...(this.state.account ? { account: this.state.account } : {}), connected: false, reason: CHANNEL_REASONS.offline });
    this.armSlowRetry();
  }

  /**
   * "Quét mã QR mới": a person chooses a fresh QR sign-in at once, whatever the saved session would do. Allowed
   * whenever the channel is not connected, no QR flow runs and no login runs; counted by the sign-in limit.
   */
  startQrSignIn(): Promise<void> {
    const st = this.qrSignInState();
    if (st !== "allowed") return Promise.reject(new SignInRefusedError(st));
    this.o.log.info({ previous: this.state.reason ?? "none" }, "Fresh QR sign-in chosen on the admin page");
    this.stop();
    this.stopped = false;
    this.guard = new TakeoverGuard();
    this.reconnectAttempts = 0;
    this.qrExpiries = 0;
    this.api = undefined;
    this.beginQr(this.factory());
    return Promise.resolve();
  }

  /**
   * Signs in with the saved session, through the login gate. "none": no session; "busy": another login runs (none
   * started); "offline": no answer from Zalo (network, DNS, a 60 s timeout, or any unknown error while Zalo does not
   * answer either); "refused": Zalo turned the session down; "stale": the channel was stopped or restarted meanwhile.
   * A login that timed out but signs in later is still used while the channel is not connected and not stopped.
   */
  private async trySavedSession(): Promise<LoginOutcome | "stale" | "busy"> {
    const saved = this.store.load();
    if (saved === undefined) return "none";
    const login = this.gate.run(() => this.factory().login(saved));
    if (login === "busy") {
      this.o.log.warn({}, "Another Zalo login is still running; not starting a second one");
      return "busy";
    }
    const epoch = this.epoch;
    const before = this.state;
    this.setState({ ...(before.account ? { account: before.account } : {}), connected: false, reason: CHANNEL_REASONS.connecting });
    let api: ZcaApiLike;
    try {
      api = await this.withTimeout(login, SESSION_LOGIN_TIMEOUT_MS);
    } catch (err) {
      if (err instanceof LoginTimeoutError) this.useLateSignIn(login);
      if (epoch !== this.epoch) return "stale";
      let kind = classifyLoginError(err);
      // Zalo answers but the session fails: it is dead, and only a QR helps. A timeout is never that: the login is
      // still running and its result unknown, so it stays "offline" (session kept, slow retry) without a probe. Nor is
      // an HTTP error status of Zalo's login servers (a 502 during an outage): the probe asks another host that may answer.
      if (kind === "offline" && !(err instanceof LoginTimeoutError) && !isLoginHttpStatusError(err) && (await this.reachable())) kind = "refused";
      if (epoch !== this.epoch) return "stale";
      this.lastSessionError = kind;
      this.o.log.warn({ errName: errName(err), kind }, "Saved Zalo session did not sign in");
      if (this.state.reason === CHANNEL_REASONS.connecting) this.setState(before);
      return kind;
    }
    if (this.stopped || this.state.connected) return "stale";
    // attach() throws only for the dev guard, which has set its own reason: the caller sees it.
    await this.attach(api);
    return "ok";
  }

  /** A session login that timed out may still sign in: then it is used, unless the channel stopped or connected meanwhile. */
  private useLateSignIn(login: Promise<ZcaApiLike>): void {
    login.then(
      (api) => {
        if (this.stopped || this.state.connected || this.onEvent === undefined) return;
        this.o.log.info({}, "A Zalo login that had timed out signed in after all");
        this.cancelSlowRetry?.();
        this.cancelSlowRetry = undefined;
        this.attach(api).catch((err: unknown) => this.o.log.warn({ errName: errName(err) }, "Late Zalo sign-in could not be attached"));
      },
      () => undefined,
    );
  }

  private async reachable(): Promise<boolean> {
    try {
      return await (this.o.isZaloReachable ?? defaultZaloReachable)();
    } catch {
      return false;
    }
  }

  /** Rejects with `LoginTimeoutError` when `p` has not settled after `ms` (on the injected clock). */
  private withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const cancel = this.o.clock.setTimer(new Date(this.o.clock.now().getTime() + ms), () => reject(new LoginTimeoutError()));
      p.then(
        (v) => {
          cancel();
          resolve(v);
        },
        (e: unknown) => {
          cancel();
          reject(e instanceof Error ? e : new Error(String(e)));
        },
      );
    });
  }

  /** The end states in which the saved session is tried again in the background. */
  private slowRetryState(): boolean {
    if (this.state.connected || this.qrLive) return false;
    const r = this.state.reason;
    return r === CHANNEL_REASONS.offline || r === CHANNEL_REASONS.needsSignIn || r === CHANNEL_REASONS.qrFailed || r === QR_EXPIRED_REASON;
  }

  /**
   * In an end state: every 20 minutes one try with the saved session, until a connection or a person's sign-in. Offline,
   * the first three tries come after 1, 2 and 5 minutes.
   */
  private armSlowRetry(): void {
    this.cancelSlowRetry?.();
    const wait = (this.state.reason === CHANNEL_REASONS.offline ? OFFLINE_RETRY_MS[this.offlineTries++] : undefined) ?? SLOW_RETRY_MS;
    this.cancelSlowRetry = this.o.clock.setTimer(new Date(this.o.clock.now().getTime() + wait), () => {
      this.cancelSlowRetry = undefined;
      if (!this.slowRetryState() || this.onEvent === undefined) return;
      this.o.log.info({}, "Retrying Zalo with the saved session");
      const wasStopped = this.stopped;
      this.stopped = false;
      // A connection resets the count; offline keeps the end state and re-arms this retry; a session Zalo refused is
      // not tried again (only a person's sign-in helps).
      this.trySavedSession()
        .then((outcome) => {
          if (outcome === "stale" || outcome === "ok") return;
          this.stopped = wasStopped;
          if ((outcome === "offline" || outcome === "busy") && this.slowRetryState()) return this.armSlowRetry();
          if (outcome === "refused" || outcome === "none") this.setState({ ...(this.state.account ? { account: this.state.account } : {}), connected: false, reason: CHANNEL_REASONS.needsSignIn });
        })
        .catch((err: unknown) => this.o.log.error({ errName: errName(err) }, "Background Zalo retry failed"));
    });
  }

  /**
   * Starts the QR flow in the background, if the sign-in limit allows; otherwise waits until it does (the status
   * says until when). A newer flow makes an older one go quiet: it is aborted, its codes and its result are dropped.
   */
  private beginQr(client: ZcaClientLike): void {
    this.cancelQrWait?.();
    this.cancelQrWait = undefined;
    // Never a QR login beside another login (the gate): wait until it has settled, then decide again.
    if (this.gate.busy) {
      const epoch = this.epoch;
      this.o.log.info({}, "A Zalo login is still running; the QR sign-in waits for it");
      void this.gate.whenFree().then(() => (epoch === this.epoch && !this.stopped && !this.state.connected ? this.beginQr(client) : undefined));
      return;
    }
    const limit = this.o.signInLimit?.state();
    if (limit?.nextAt) {
      const at = limit.nextAt;
      this.o.log.warn({ retryAt: at.toISOString() }, "Too many fresh sign-ins lately; waiting before the next QR");
      this.setState({ connected: false, needsQr: true, reason: CHANNEL_REASONS.signInWait, retryAt: at });
      this.cancelQrWait = this.o.clock.setTimer(at, () => {
        this.cancelQrWait = undefined;
        if (!this.stopped) this.beginQr(this.factory());
      });
      return;
    }
    this.o.signInLimit?.record();
    this.abortQr();
    const attempt = ++this.qrAttempt;
    this.qrLive = true;
    this.setState({ connected: false, needsQr: true, reason: CHANNEL_REASONS.waitingQr });
    this.watchQr(attempt);
    // The QR flow can take minutes (a person must scan it), so it must not hold up the bot's start.
    void this.qrSignIn(client, attempt).then(
      () => {
        if (attempt !== this.qrAttempt) return;
        this.qrLive = false;
        this.cancelQrWatch?.();
      },
      (err: unknown) => {
        if (attempt !== this.qrAttempt) return;
        this.qrLive = false;
        this.cancelQrWatch?.();
        this.o.log.error({ errName: errName(err) }, "QR sign-in failed");
        // attach() has already recorded its own reason (the dev guard); do not hide it behind a generic one.
        if (this.state.reason === DEV_PRODUCTION_REASON) return;
        this.setState({ connected: false, needsQr: true, reason: this.qrExpiries >= MAX_QR_EXPIRIES ? QR_EXPIRED_REASON : CHANNEL_REASONS.qrFailed });
        // A saved session that only failed for want of a network is tried again when the network comes back.
        if (this.lastSessionError === "offline" && this.store.load() !== undefined) this.armSlowRetry();
      },
    );
  }

  /** (Re)arms the silence watch of QR flow `attempt`: every QR event resets it. */
  private watchQr(attempt: number): void {
    this.cancelQrWatch?.();
    this.cancelQrWatch = this.o.clock.setTimer(new Date(this.o.clock.now().getTime() + QR_SILENCE_MS), () => {
      this.cancelQrWatch = undefined;
      if (attempt !== this.qrAttempt || !this.qrLive || this.stopped) return;
      this.o.log.warn({}, "QR sign-in reported nothing for 3 minutes; aborted");
      this.abortQr();
      this.qrAttempt++; // its late codes and result are dropped
      this.setState({ connected: false, needsQr: true, reason: CHANNEL_REASONS.qrFailed });
      if (this.lastSessionError === "offline" && this.store.load() !== undefined) this.armSlowRetry();
    });
  }

  /** Ends the running QR flow, if any (its last code is no longer shown or renewed). */
  private abortQr(): void {
    const abort = this.qrAbort;
    this.qrAbort = undefined;
    this.qrLive = false;
    try {
      abort?.();
    } catch {
      // an ended flow may refuse
    }
  }

  /**
   * A login has hung for 10 minutes: zca-js ignores aborts, so only a fresh process ends it. The status says so (the
   * bot raises one critical alert, and the program that holds the connection ends); the saved session stays for the next start.
   */
  private loginStuck(): void {
    this.o.log.error({}, "A Zalo login has made no progress for 10 minutes; only a fresh process ends it");
    this.setState({ ...(this.state.account ? { account: this.state.account } : {}), connected: false, reason: CHANNEL_REASONS.loginStuck });
  }

  /** Stops listening and the session refresh. Safe to call twice. */
  stop(): void {
    this.stopped = true;
    this.epoch++;
    // A running QR flow is over for us: its later codes and result are dropped (its login may still hold the gate).
    this.qrAttempt++;
    this.abortQr();
    this.generation++;
    this.cancelRefresh?.();
    this.cancelRefresh = undefined;
    this.cancelReconnect?.();
    this.cancelReconnect = undefined;
    this.cancelQrWait?.();
    this.cancelQrWait = undefined;
    this.cancelQrWatch?.();
    this.cancelQrWatch = undefined;
    this.cancelSlowRetry?.();
    this.cancelSlowRetry = undefined;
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
    if ((msg.images?.length ?? 0) + (msg.files?.length ?? 0) > 0) return this.sendAttachments(msg);
    return msg.pin !== undefined && msg.threadKind === "group" ? this.sendNote(msg, msg.pin) : this.sendText(msg);
  }

  /** Zalo pins no message for him, but a note it pins as it is written. Where the group's members may not do that Zalo says no, and the message goes in its place, if there is one. */
  private async sendNote(msg: OutgoingMessage, pin: Pin): Promise<SentRef> {
    const api = this.api;
    if (api === undefined || !this.state.connected) throw new ChannelSendError("Zalo is not connected", false);
    const words = pin.text ?? msg.text ?? "";
    if (words === "") throw new ChannelSendError("Nothing to send", false);
    // The note to change may be gone, and nobody knows how Zalo says so: refused, the words get a new one.
    const note = (pin.note !== undefined ? await this.writeNote(api, msg.threadId, words, pin.note) : undefined) ?? (await this.writeNote(api, msg.threadId, words));
    if (note !== undefined) return { msgId: noteId(note), at: this.o.clock.now(), pinned: true };
    return msg.text === undefined ? { msgId: NOT_PINNED, at: this.o.clock.now(), pinned: false } : { ...(await this.sendText(msg)), pinned: false };
  }

  /** Notes whose answer never came, by group and words, and since when. */
  private readonly unanswered = new Map<string, Date>();

  /**
   * Writes a pinned note, or gives the note `old` these words. Its number; undefined when Zalo said no. A note whose answer got lost is looked for in the group's list,
   * at once and again before it is written a second time (a slow request may still have arrived): one that is not there may be tried again, and where
   * the list does not tell it may have been sent.
   */
  private async writeNote(api: ZcaApiLike, groupId: string, title: string, old?: string): Promise<string | undefined> {
    const key = `${groupId} ${title}`;
    const find = async (since: Date): Promise<string | undefined> => {
      try {
        return await this.noteIn(api, groupId, title, old ?? since);
      } catch (err) {
        throw new ChannelSendError("Zalo did not say whether the note is there", true, { cause: err });
      }
    };
    const before = this.unanswered.get(key);
    const since = before ?? this.o.clock.now();
    let note = before === undefined ? undefined : await find(before);
    if (note === undefined) {
      try {
        const said = await this.withTimeout(old === undefined ? api.createNote({ title, pinAct: true }, groupId) : api.editNote({ title, topicId: old, pinAct: true }, groupId), NOTE_TIMEOUT_MS);
        note = said?.id ?? old;
      } catch (err) {
        const e = classifySendError(err);
        if (e.refused) {
          this.o.log.info({ groupId, code: (err as ZaloApiError).code, err: e.message, changed: old !== undefined }, "Zalo did not let a note be pinned");
          return undefined;
        }
        if (!e.maybeSent) throw e;
        this.o.log.warn({ groupId, errName: errName(err) }, "No answer about a note; looking for it in the group");
      }
      if (note === undefined) {
        this.unanswered.set(key, since);
        note = await find(since);
        if (note === undefined) throw new ChannelSendError("Zalo did not answer, and the note is not there", false);
      }
    }
    this.unanswered.delete(key);
    return String(note);
  }

  /** The note `which` when it has these words, or his own with these words written since then. Throws when the list does not tell. */
  private async noteIn(api: ZcaApiLike, groupId: string, title: string, which: string | Date): Promise<string | undefined> {
    const { items } = await this.withTimeout(api.getListBoard({ page: 1, count: NOTES_LISTED }, groupId), NOTE_TIMEOUT_MS);
    const plain = (s: string | undefined): string => (s ?? "").normalize("NFC").replace(/\s+/gu, " ").trim();
    // Seconds or milliseconds: nothing says which. Without a time it counts as new, for a note too few is better than one too many.
    const old = (n: ZcaNote, since: Date): boolean => Number(n.createTime) * (Number(n.createTime) < 1e12 ? 1000 : 1) < since.getTime() - CLOCKS_APART_MS;
    const notes = items.filter((i) => i.boardType === (BoardType.Note as number)).map((i) => i.data as ZcaNote);
    const found = notes.find((n) => plain(n.params?.title) === plain(title) && (typeof which === "string" ? String(n.id) === which : String(n.creatorId) === this.ownId && !old(n, which)));
    if (found === undefined && items.length >= NOTES_LISTED) throw new Error("The group has more notes than its list shows at once");
    return found?.id;
  }

  private async sendText(msg: OutgoingMessage): Promise<SentRef> {
    const api = this.api;
    if (api === undefined || !this.state.connected) throw new ChannelSendError("Zalo is not connected", false);
    if (msg.text === undefined || msg.text.length === 0) throw new ChannelSendError("Nothing to send", false);

    const quote = msg.quote === undefined ? undefined : this.quoteFor(msg.quote);
    const content: MessageContent = { ...(await this.tagged(msg)), ...(quote !== undefined ? { quote } : {}) };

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

  /** Sends one at a time: the upload probe below belongs to a single send. */
  private attachmentQueue: Promise<unknown> = Promise.resolve();
  private uploadProbe: UploadProbe | undefined;
  private readonly probedApis = new WeakSet<object>();

  /**
   * zca-js's `sendMessage` uploads (`api.uploadAttachment`) and then posts the messages, but it gives no sign of which step failed, and
   * an upload may hang for minutes on a bad line, or for ever when the event that confirms a file is lost. So the channel wraps
   * `uploadAttachment` once per sign-in: it notes that the upload began and whether it finished, gives up after `limitMs`, and has the
   * text posted between the upload and the pictures. An upload alone shows nothing to anybody: it only stores the bytes.
   */
  private watchUploads(api: ZcaApiLike): void {
    if (this.probedApis.has(api)) return;
    this.probedApis.add(api);
    const original = api.uploadAttachment.bind(api) as (...a: unknown[]) => Promise<unknown>;
    api.uploadAttachment = async (...args: unknown[]) => {
      const probe = this.uploadProbe;
      if (probe === undefined) return original(...args);
      probe.started = true;
      const uploaded = await new Promise((resolve, reject) => {
        const cancel = this.o.clock.setTimer(new Date(this.o.clock.now().getTime() + probe.limitMs), () => reject(new UploadTimeoutError()));
        original(...args).then(
          (v) => {
            cancel();
            resolve(v);
          },
          (e: unknown) => {
            cancel();
            reject(e instanceof Error ? e : new Error(String(e)));
          },
        );
      });
      probe.finished = true;
      await probe.then();
      return uploaded;
    };
  }

  private sendAttachments(msg: OutgoingMessage): Promise<SentRef> {
    const run = this.attachmentQueue.then(() => this.sendAttachmentsNow(msg, msg.images ?? [], msg.files ?? []));
    this.attachmentQueue = run.catch(() => undefined);
    return run;
  }

  /**
   * Sends pictures and files. One picture alone carries the text as its caption, in one message (a quote is left out: zca-js would split
   * the caption off). Otherwise the text is a message of its own, and every picture and file after it one more.
   * Nothing is posted before all of it is uploaded, so a failure up to there sent nothing and the outbox may try again. After that some
   * of it may be out: "may have been sent", never repeated.
   */
  private async sendAttachmentsNow(msg: OutgoingMessage, images: string[], files: string[]): Promise<SentRef> {
    const sources = [...(await Promise.all(images.map((p) => imageSource(p)))), ...(await Promise.all(files.map((p) => fileSource(p))))];
    const api = this.api;
    if (api === undefined || !this.state.connected) throw new ChannelSendError("Zalo is not connected", false);
    const caption = images.length === 1 && files.length === 0;
    const content = caption ? await this.tagged(msg) : { msg: "" };
    let textRef: SentRef | undefined;
    const say = async (): Promise<void> => {
      if (!caption && msg.text !== undefined && msg.text.length > 0) textRef = await this.sendText(msg);
    };
    this.watchUploads(api);
    const probe: UploadProbe = { started: false, finished: false, limitMs: this.o.uploadTimeoutMs ?? (files.length > 0 ? FILES_TIMEOUT_MS : PICTURES_TIMEOUT_MS), then: say };
    this.uploadProbe = probe;
    let res: Awaited<ReturnType<ZcaApiLike["sendMessage"]>>;
    try {
      // zca-js posts a GIF without that upload step.
      if (sources.every((s) => /\.gif$/iu.test(s.filename))) await say();
      res = await api.sendMessage({ ...content, attachments: sources }, msg.threadId, msg.threadKind === "group" ? ThreadType.Group : ThreadType.User);
    } catch (err) {
      const e = err instanceof ChannelSendError ? err : err instanceof UploadTimeoutError ? new ChannelSendError(err.message, false, { cause: err }) : classifySendError(err);
      const nothingPosted = probe.started && !probe.finished;
      // `err` is a ChannelSendError when it was the text that failed.
      const somePosted = textRef !== undefined || (probe.finished && !caption && e !== err);
      const maybeSent = !nothingPosted && (somePosted || e.maybeSent);
      throw maybeSent === e.maybeSent ? e : new ChannelSendError(e.message, maybeSent, { cause: err });
    } finally {
      this.uploadProbe = undefined;
    }
    const ids = [...(textRef ? [textRef.msgId] : []), ...[res?.message, ...(res?.attachment ?? [])].flatMap((m) => (m === null || m === undefined ? [] : [String(m.msgId)]))];
    const first = ids[0];
    if (first === undefined) throw new ChannelSendError("Zalo accepted the files but returned no message id", true);
    const cliMsgId = textRef?.cliMsgId ?? (await this.learnCliMsgId(first));
    return { msgId: first, ...(cliMsgId !== undefined ? { cliMsgId } : {}), at: this.o.clock.now(), ...(ids.length > 1 ? { also: ids.slice(1) } : {}) };
  }

  /** Zalo's typing bubble. Fire and forget for the caller; never retried. Throws when not connected or when Zalo refuses. */
  async typing(threadId: string, threadKind: "user" | "group"): Promise<void> {
    const api = this.api;
    if (api === undefined || !this.state.connected) throw new ChannelSendError("Zalo is not connected", false);
    try {
      if (threadKind === "group") await api.sendTypingEvent(threadId, ThreadType.Group);
      else await api.sendTypingEvent(threadId, ThreadType.User, DestType.User);
    } catch (err) {
      throw classifySendError(err);
    }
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

  async unsend(ref: MessageRef): Promise<void> {
    const note = noteOf(ref.msgId);
    if (note !== undefined) return void (await this.withTimeout(this.requireApi().removeReminder(note, ref.threadId, ThreadType.Group), NOTE_TIMEOUT_MS));
    const cliMsgId = ref.cliMsgId.length > 0 ? ref.cliMsgId : this.cachedCliMsgId(ref.msgId);
    if (cliMsgId === undefined) throw new Error("Unknown cliMsgId for this message, cannot take it back");
    await this.withTimeout(this.requireApi().undo({ msgId: ref.msgId, cliMsgId }, ref.threadId, ref.threadKind === "group" ? ThreadType.Group : ThreadType.User), ACCOUNT_INFO_TIMEOUT_MS);
  }

  async listGroups(): Promise<GroupInfo[]> {
    const api = this.requireApi();
    const ids = Object.keys((await api.getAllGroups()).gridVerMap);
    const groups: GroupInfo[] = [];
    for (let i = 0; i < ids.length; i += GROUP_BATCH) {
      const { gridInfoMap } = await api.getGroupInfo(ids.slice(i, i + GROUP_BATCH));
      for (const g of Object.values(gridInfoMap)) {
        if (g.hasMoreMember) this.o.log.warn({ groupId: g.groupId }, "Zalo returned only part of this group's member list (paging comes later)");
        const members = memberList(g, this.ownId);
        groups.push({ id: g.groupId, name: g.name, memberCount: g.totalMember ?? members.length, memberIds: members.map((m) => m.id) });
      }
    }
    return groups;
  }

  async oldMessages(groupId: string, from?: OldMessagesPage["next"]): Promise<OldMessagesPage> {
    let page: Awaited<ReturnType<ZcaApiLike["getCloudMessage"]>>;
    try {
      page = await this.withTimeout(this.requireApi().getCloudMessage(groupId, from?.before, { isOld: from?.old ?? false }), ACCOUNT_INFO_TIMEOUT_MS);
    } catch (err) {
      if (err instanceof ZaloApiError && err.code === NO_OLDER_MESSAGES) return { messages: [] };
      throw err;
    }
    const messages = page.groupMsgs.map((m) => normalizeZca(m, this.ownId, { selfNames: this.o.selfNames })).filter((m) => m !== null && m.kind === "message") as IncomingEvent[];
    const more = page.hasMore === 1 && page.lastMsgId !== "" && page.lastMsgId !== from?.before;
    return { messages, ...(more ? { next: { before: page.lastMsgId, old: page.isOld === 1 } } : {}) };
  }

  /** Takes Zalo's answers while `recent` waits for them. */
  private onRecent: ((raws: unknown[]) => void) | undefined;

  /** Four requests: messages and hearts, of direct chats and of groups. What has not come after 15 seconds is left out; how far back Zalo's answer reaches is not known. */
  async recent(): Promise<RecentEvents> {
    const { listener } = this.requireApi();
    const found: IncomingEvent[] = [];
    let open = 4;
    const all = new Promise<void>((resolve) => {
      this.onRecent = (raws) => {
        for (const raw of raws) {
          const event = this.read(raw);
          if (event !== null) found.push(event);
        }
        if (--open === 0) resolve();
      };
    });
    try {
      for (const type of [ThreadType.User, ThreadType.Group]) {
        listener.requestOldMessages(type);
        listener.requestOldReactions(type);
      }
      await Promise.race([all, this.o.clock.sleep(RECENT_TIMEOUT_MS)]);
    } finally {
      this.onRecent = undefined;
    }
    return { events: found, whole: false };
  }

  /** `only`: these members alone. */
  async groupMembers(groupId: string, only?: readonly string[]): Promise<MemberInfo[]> {
    const info = (await this.requireApi().getGroupInfo(groupId)).gridInfoMap[groupId];
    if (info === undefined) return [];
    if (info.hasMoreMember) this.o.log.warn({ groupId }, "Zalo returned only part of this group's member list (paging comes later)");
    const members = memberList(info, this.ownId).filter((m) => only === undefined || only.includes(m.id));
    // Live groups list only member IDs (currentMems is empty), so the names come from a second lookup.
    const nameless = members.filter((m) => m.displayName === "").map((m) => m.id);
    if (nameless.length > 0) {
      try {
        const { profiles } = await this.requireApi().getGroupMembersInfo(nameless);
        const names = new Map<string, string>();
        for (const [key, p] of Object.entries(profiles ?? {})) {
          const name = p.displayName || p.zaloName || "";
          if (name !== "") names.set(p.id ?? key.replace(/_\d+$/u, ""), name);
        }
        for (const m of members) if (m.displayName === "") m.displayName = names.get(m.id) ?? "";
      } catch (err) {
        this.o.log.warn({ groupId, errName: errName(err) }, "Could not look up the names of this group's members");
      }
    }
    return members;
  }

  /** A plain fetch: it signs nothing in and sends nothing, so any program may do it. */
  downloadMedia(att: AttachmentRef, maxBytes = MAX_MEDIA_BYTES): Promise<DownloadedMedia> {
    return downloadMedia(att, maxBytes, this.o);
  }

  private requireApi(): ZcaApiLike {
    if (this.api === undefined) throw new Error("Zalo is not signed in");
    return this.api;
  }

  /** Calls `fn` on every status change (as the `onStatus` option does). Returns a function that stops listening. */
  onStatus(fn: (s: ChannelStatus) => void): () => void {
    this.statusListeners.add(fn);
    return () => void this.statusListeners.delete(fn);
  }

  private setState(next: ChannelStatus): void {
    this.state = next;
    for (const fn of [this.o.onStatus, ...this.statusListeners]) {
      try {
        fn?.(this.status());
      } catch (err) {
        this.o.log.error({ errName: errName(err) }, "Status callback threw");
      }
    }
  }

  /** The QR login, through the gate: its slot is held until zca-js settles it (also through its loginCookie). */
  private async qrSignIn(client: ZcaClientLike, attempt: number): Promise<void> {
    const login = this.gate.run(() => client.loginQR({}, (e) => this.onQrEvent(e, attempt)));
    if (login === "busy") throw new Error("Another Zalo login is still running");
    const api = await login;
    if (this.stopped || attempt !== this.qrAttempt) return;
    await this.attach(api);
  }

  private onQrEvent(e: LoginQRCallbackEvent, attempt: number): void {
    if (attempt !== this.qrAttempt) {
      // A newer sign-in replaced this one: stop the old code from being shown or renewed.
      (e as { actions?: { abort?: () => void } | null }).actions?.abort?.();
      return;
    }
    this.watchQr(attempt);
    this.gate.touch(); // the flow is alive
    const actions = (e as { actions?: { abort?: () => void } | null }).actions;
    if (typeof actions?.abort === "function") this.qrAbort = () => actions.abort?.();
    switch (e.type) {
      case LoginQRCallbackEventType.QRCodeGenerated:
        try {
          this.o.onQr(Buffer.from(e.data.image.replace(/^data:image\/png;base64,/u, ""), "base64"));
        } catch (err) {
          this.o.log.error({ errName: errName(err) }, "QR callback threw");
        }
        break;
      case LoginQRCallbackEventType.QRCodeExpired:
        if (++this.qrExpiries >= MAX_QR_EXPIRIES) e.actions.abort();
        else e.actions.retry();
        break;
      case LoginQRCallbackEventType.QRCodeScanned:
        this.o.log.info({}, "QR scanned, waiting for confirmation on the phone");
        break;
      case LoginQRCallbackEventType.QRCodeDeclined:
        this.o.log.warn({}, "QR sign-in declined on the phone");
        e.actions.abort();
        break;
      case LoginQRCallbackEventType.GotLoginInfo:
        // The session is saved in attach(), after the dev guard has seen the account id.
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
    const epoch = this.epoch;
    this.api = api;
    this.ownId = ownId;
    let name = ownId;
    try {
      const profile = (await this.withTimeout(api.fetchAccountInfo(), ACCOUNT_INFO_TIMEOUT_MS)).profile;
      name = profile.displayName || profile.zaloName || ownId;
    } catch (err) {
      this.o.log.warn({ errName: errName(err) }, "Could not read the Zalo account name");
    }
    // Stopped or restarted meanwhile: this sign-in is no longer wanted.
    if (epoch !== this.epoch) return;
    this.saveSession(api);
    this.armRefresh();
    this.wire(api, ++this.generation);
    this.setState({ connected: false, account: { id: ownId, name }, reason: CHANNEL_REASONS.connecting });
    // zca-js's own retry cannot be stopped once a close is in flight, so the channel reconnects itself.
    api.listener.start({ retryOnClose: false });
  }

  private wire(api: ZcaApiLike, gen: number): void {
    const l = api.listener;
    /** Runs a handler only for the current listener, and never lets it throw into zca-js. */
    const on = <A extends unknown[]>(event: string, fn: (...args: A) => void): void => {
      l.on(event, ((...args: A) => {
        if (gen !== this.generation || this.stopped) return;
        try {
          fn(...args);
        } catch (err) {
          this.o.log.error({ errName: errName(err), event }, "Zalo listener handler threw");
        }
      }) as unknown as (...args: never[]) => void);
    };
    const ingest = (raw: unknown): void => this.ingest(raw);
    on("message", ingest);
    on("reaction", ingest);
    on("group_event", ingest);
    for (const event of ["old_messages", "old_reactions"]) on(event, (raws: unknown) => this.onRecent?.(Array.isArray(raws) ? raws : []));
    on("connected", () => {
      this.reconnectAttempts = 0;
      this.setState({ ...(this.state.account ? { account: this.state.account } : {}), connected: true, since: this.o.clock.now() });
    });
    on("disconnected", () => this.setState({ ...this.state, connected: false, reason: CHANNEL_REASONS.reconnecting }));
    // With retryOnClose off, "closed" follows every drop and is the one place that decides what happens next.
    on("closed", (code: number) => {
      if (this.guard.onClose(code, this.o.clock.now()) === "stop") this.haltForTakeover();
      else this.scheduleReconnect(api, gen);
    });
    on("error", (err: unknown) => this.o.log.warn({ errName: errName(err) }, "Zalo listener error"));
  }

  private scheduleReconnect(api: ZcaApiLike, gen: number): void {
    this.cancelReconnect?.();
    if (this.reconnectAttempts >= MAX_RECONNECTS) {
      // Fast retries for ever would hide the "Đăng nhập lại" button for ever: offer it, and keep a slow retry with
      // the saved session (never a QR) so a network that comes back is picked up on its own.
      this.stop();
      this.setState({ ...this.state, connected: false, reason: CHANNEL_REASONS.needsSignIn });
      this.o.log.warn({ attempts: this.reconnectAttempts }, "Zalo did not reconnect after repeated tries; retrying with the saved session every 20 minutes");
      this.offlineTries = OFFLINE_RETRY_MS.length; // it was tried for 20 minutes already
      this.armSlowRetry();
      return;
    }
    const delay = RECONNECT_DELAYS_MS[Math.min(this.reconnectAttempts, RECONNECT_DELAYS_MS.length - 1)] as number;
    this.reconnectAttempts++;
    this.setState({ ...this.state, connected: false, reason: CHANNEL_REASONS.reconnecting });
    this.cancelReconnect = this.o.clock.setTimer(new Date(this.o.clock.now().getTime() + delay), () => {
      this.cancelReconnect = undefined;
      if (gen !== this.generation || this.stopped) return;
      try {
        api.listener.start({ retryOnClose: false });
      } catch (err) {
        this.o.log.warn({ errName: errName(err) }, "Zalo reconnect failed to start");
        this.scheduleReconnect(api, gen);
      }
    });
  }

  private haltForTakeover(): void {
    this.stop();
    this.setState({ ...this.state, connected: false, reason: TAKEOVER_REASON });
    this.o.log.warn({}, "Another session took over the Zalo account twice within 10 minutes; listener stopped");
  }

  private read(raw: unknown): IncomingEvent | null {
    try {
      const event = normalizeZca(raw, this.ownId, { selfNames: this.o.selfNames });
      if (event?.kind === "message") this.cache.put(event.msgId, (raw as { data: unknown }).data);
      return event;
    } catch (err) {
      this.o.log.warn({ errName: errName(err) }, "Could not read a Zalo payload");
      return null;
    }
  }

  private ingest(raw: unknown): void {
    const event = this.read(raw);
    if (event === null) return;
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
    const arrived = await this.cache.waitFor(msgId, this.o.echoWaitMs ?? 3000);
    if (!arrived) this.o.log.warn({ msgId }, "Own message echo did not arrive; reactions to it need a cliMsgId");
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

  /** The text of a message with its tags. Zalo tags are positions inside the text, so each "@Name" must be in it: missing ones are prepended. */
  private async tagged(o: OutgoingMessage): Promise<Pick<MessageContent, "msg" | "mentions">> {
    const text = o.text ?? "";
    const ids = o.threadKind === "group" ? [...new Set(o.mentionIds ?? [])] : [];
    if (text === "" || ids.length === 0) return { msg: text };
    let names: Map<string, string>;
    try {
      names = new Map((await this.withTimeout(this.groupMembers(o.threadId, ids), ACCOUNT_INFO_TIMEOUT_MS)).map((m) => [m.id, m.displayName]));
    } catch (err) {
      this.o.log.warn({ errName: errName(err) }, "Could not look up names for mentions, sending without them");
      return { msg: text };
    }
    const wanted = ids.flatMap((uid) => {
      const name = names.get(uid);
      return name ? [{ uid, token: `@${name}` }] : [];
    });
    const prefixed: { uid: string; pos: number; len: number }[] = [];
    let prefix = "";
    for (const w of wanted.filter((x) => !text.includes(x.token))) {
      prefixed.push({ uid: w.uid, pos: prefix.length, len: w.token.length });
      prefix += `${w.token} `;
    }
    const inText = wanted.filter((x) => text.includes(x.token)).map((w) => ({ uid: w.uid, pos: prefix.length + text.indexOf(w.token), len: w.token.length }));
    const msg = prefix + text;
    const mentions = [...prefixed, ...inText];
    if (wanted.length < ids.length) this.o.log.warn({ unknown: ids.length - wanted.length }, "Some mentioned members are not in the group");
    return { msg, ...(mentions.length > 0 ? { mentions } : {}) };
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
