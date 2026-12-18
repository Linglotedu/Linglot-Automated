/** A stored setting override and the default it masks (absent when the scope or path is unknown). */
export type OverrideDefault = { scope: string; path: string; classId: string; default?: unknown };

/**
 * What the bot may tell or ask the launcher. `job-error`: a scheduled job failed (the launcher watches these for 24 h
 * after an update). `overrides`: the answer to `overrides-request`.
 */
export type BotToLauncher =
  | { type: "update-request" } | { type: "rollback-request"; from?: string; to?: string } | { type: "status-request" }
  | { type: "job-error"; job: string; at: string }
  | { type: "overrides"; items: OverrideDefault[] };

/** The launcher's update state; Task 26 defines the full `UpdateStatus`, this is the part the bot relies on. */
export type LauncherUpdateStatus = { state: string; messageVi: string; /** English (absent from an older launcher). */ messageEn?: string; at: string; from?: string; to?: string; /** What changes in the update (one line per release), shown before the admin page asks for it. */ notesVi?: string[]; /** Where a rollback would go now ("" for nowhere; absent from an older launcher). */ rollbackTo?: string };

/**
 * `stop`: the launcher asks the bot to shut down cleanly and exit 0 (the launcher does not restart it afterwards).
 * `overrides-request`: the updater wants this machine's setting overrides for its notes. `alerts-pending`: the
 * launcher left an alert file in `data/alerts/pending`; the bot should read it now.
 */
export type LauncherToBot = { type: "update-status"; status: LauncherUpdateStatus } | { type: "stop" } | { type: "overrides-request" } | { type: "alerts-pending" };

/** The bot's side of the launcher IPC channel (M20). Every request returns false when no launcher is listening. */
export interface LauncherLink {
  /** True when the bot was started by the launcher with an IPC channel. */
  readonly connected: boolean;
  requestUpdate(): boolean;
  /** `from`/`to`: the versions the page showed; the launcher ignores the request when `from` no longer runs. */
  requestRollback(o?: { from?: string; to?: string }): boolean;
  requestStatus(): boolean;
  /** The last status the launcher sent. */
  lastStatus(): LauncherUpdateStatus | undefined;
  onStatus(fn: (s: LauncherUpdateStatus) => void): () => void;
  /** Called when the launcher asks the bot to stop. */
  onStop(fn: () => void): () => void;
  /** Tells the launcher a scheduled job failed. */
  reportJobError(job: string, at: Date): boolean;
  /** What to answer when the launcher asks for the setting overrides (empty until set). */
  setOverridesProvider(fn: () => OverrideDefault[]): void;
  /** Called when the launcher left a pending alert file. */
  onAlertsPending(fn: () => void): () => void;
  close(): void;
}

/** The parts of `process` the link uses (injected in tests). */
export type IpcProcess = {
  send?: (message: unknown) => boolean;
  connected?: boolean;
  on(event: "message", fn: (m: unknown) => void): unknown;
  off(event: "message", fn: (m: unknown) => void): unknown;
};

const typeOf = (m: unknown): unknown => (typeof m === "object" && m !== null ? (m as { type?: unknown }).type : undefined);

const callAll = (fns: Iterable<() => void>): void => {
  for (const fn of fns) {
    try {
      fn();
    } catch {
      // a listener's failure must not break the IPC channel
    }
  }
};

const isStatus = (m: unknown): m is { type: "update-status"; status: LauncherUpdateStatus } =>
  typeof m === "object" && m !== null && (m as { type?: unknown }).type === "update-status" &&
  typeof (m as { status?: { state?: unknown } }).status?.state === "string";

/** Talks to the launcher over `process.send` / `process.on("message")`. Does nothing when the bot was not forked. */
export function createLauncherLink(proc: IpcProcess = process): LauncherLink {
  const listeners = new Set<(s: LauncherUpdateStatus) => void>();
  const stopListeners = new Set<() => void>();
  const alertListeners = new Set<() => void>();
  let overrides: () => OverrideDefault[] = () => [];
  let last: LauncherUpdateStatus | undefined;
  const forked = typeof proc.send === "function";
  const onMessage = (m: unknown): void => {
    const t = typeOf(m);
    if (t === "stop") return callAll(stopListeners);
    if (t === "alerts-pending") return callAll(alertListeners);
    if (t === "overrides-request") {
      let items: OverrideDefault[] = [];
      try {
        items = overrides();
      } catch {
        // an unreadable list is sent as empty: the notes then just lack the line
      }
      send({ type: "overrides", items });
      return;
    }
    if (!isStatus(m)) return;
    last = m.status;
    for (const fn of listeners) {
      try {
        fn(m.status);
      } catch {
        // a listener's failure must not break the IPC channel
      }
    }
  };
  if (forked) proc.on("message", onMessage);
  const send = (m: BotToLauncher): boolean => {
    if (!forked || proc.connected === false) return false;
    try {
      return proc.send!(m);
    } catch {
      return false;
    }
  };
  return {
    get connected() {
      return forked && proc.connected !== false;
    },
    requestUpdate: () => send({ type: "update-request" }),
    requestRollback: (o = {}) => send({ type: "rollback-request", ...o }),
    requestStatus: () => send({ type: "status-request" }),
    lastStatus: () => last,
    onStatus(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    onStop(fn) {
      stopListeners.add(fn);
      return () => void stopListeners.delete(fn);
    },
    reportJobError: (job, at) => send({ type: "job-error", job, at: at.toISOString() }),
    setOverridesProvider(fn) {
      overrides = fn;
    },
    onAlertsPending(fn) {
      alertListeners.add(fn);
      return () => void alertListeners.delete(fn);
    },
    close() {
      listeners.clear();
      stopListeners.clear();
      alertListeners.clear();
      if (forked) proc.off("message", onMessage);
    },
  };
}

/** A launcher link for tests and the admin page's development mode: records requests, lets the test push a status. */
export class FakeLauncherLink implements LauncherLink {
  readonly sent: BotToLauncher[] = [];
  private readonly listeners = new Set<(s: LauncherUpdateStatus) => void>();
  private readonly stopListeners = new Set<() => void>();
  private readonly alertListeners = new Set<() => void>();
  private last: LauncherUpdateStatus | undefined;
  /** What the bot would answer to an overrides request. */
  overridesProvider: () => OverrideDefault[] = () => [];

  constructor(readonly connected = true) {}

  requestUpdate(): boolean {
    return this.push({ type: "update-request" });
  }
  requestRollback(o: { from?: string; to?: string } = {}): boolean {
    return this.push({ type: "rollback-request", ...o });
  }
  requestStatus(): boolean {
    return this.push({ type: "status-request" });
  }
  lastStatus(): LauncherUpdateStatus | undefined {
    return this.last;
  }
  onStatus(fn: (s: LauncherUpdateStatus) => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  onStop(fn: () => void): () => void {
    this.stopListeners.add(fn);
    return () => void this.stopListeners.delete(fn);
  }
  reportJobError(job: string, at: Date): boolean {
    return this.push({ type: "job-error", job, at: at.toISOString() });
  }
  setOverridesProvider(fn: () => OverrideDefault[]): void {
    this.overridesProvider = fn;
  }
  onAlertsPending(fn: () => void): () => void {
    this.alertListeners.add(fn);
    return () => void this.alertListeners.delete(fn);
  }
  close(): void {
    this.listeners.clear();
    this.stopListeners.clear();
    this.alertListeners.clear();
  }
  /** As if the launcher sent `alerts-pending`. */
  emitAlertsPending(): void {
    for (const fn of this.alertListeners) fn();
  }
  /** As if the launcher sent `stop`. */
  emitStop(): void {
    for (const fn of this.stopListeners) fn();
  }
  /** As if the launcher sent an `update-status` message. */
  emitStatus(status: LauncherUpdateStatus): void {
    this.last = status;
    for (const fn of this.listeners) fn(status);
  }

  private push(m: BotToLauncher): boolean {
    if (!this.connected) return false;
    this.sent.push(m);
    return true;
  }
}
