/** What the bot may ask the launcher (Task 25 implements the other side). */
export type BotToLauncher = { type: "update-request" } | { type: "rollback-request" } | { type: "status-request" };

/** The launcher's update state; Task 26 defines the full `UpdateStatus`, this is the part the bot relies on. */
export type LauncherUpdateStatus = { state: string; messageVi: string; at: string; from?: string; to?: string; /** What changes in the update (one line per release), shown before the admin page asks for it. */ notesVi?: string[] };

/** `stop`: the launcher asks the bot to shut down cleanly and exit 0 (the launcher does not restart it afterwards). */
export type LauncherToBot = { type: "update-status"; status: LauncherUpdateStatus } | { type: "stop" };

/** The bot's side of the launcher IPC channel (M20). Every request returns false when no launcher is listening. */
export interface LauncherLink {
  /** True when the bot was started by the launcher with an IPC channel. */
  readonly connected: boolean;
  requestUpdate(): boolean;
  requestRollback(): boolean;
  requestStatus(): boolean;
  /** The last status the launcher sent. */
  lastStatus(): LauncherUpdateStatus | undefined;
  onStatus(fn: (s: LauncherUpdateStatus) => void): () => void;
  /** Called when the launcher asks the bot to stop. */
  onStop(fn: () => void): () => void;
  close(): void;
}

/** The parts of `process` the link uses (injected in tests). */
export type IpcProcess = {
  send?: (message: unknown) => boolean;
  connected?: boolean;
  on(event: "message", fn: (m: unknown) => void): unknown;
  off(event: "message", fn: (m: unknown) => void): unknown;
};

const isStop = (m: unknown): boolean => typeof m === "object" && m !== null && (m as { type?: unknown }).type === "stop";

const isStatus = (m: unknown): m is { type: "update-status"; status: LauncherUpdateStatus } =>
  typeof m === "object" && m !== null && (m as { type?: unknown }).type === "update-status" &&
  typeof (m as { status?: { state?: unknown } }).status?.state === "string";

/** Talks to the launcher over `process.send` / `process.on("message")`. Does nothing when the bot was not forked. */
export function createLauncherLink(proc: IpcProcess = process): LauncherLink {
  const listeners = new Set<(s: LauncherUpdateStatus) => void>();
  const stopListeners = new Set<() => void>();
  let last: LauncherUpdateStatus | undefined;
  const forked = typeof proc.send === "function";
  const onMessage = (m: unknown): void => {
    if (isStop(m)) {
      for (const fn of stopListeners) {
        try {
          fn();
        } catch {
          // a listener's failure must not break the IPC channel
        }
      }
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
    requestRollback: () => send({ type: "rollback-request" }),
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
    close() {
      listeners.clear();
      stopListeners.clear();
      if (forked) proc.off("message", onMessage);
    },
  };
}

/** A launcher link for tests and the admin page's development mode: records requests, lets the test push a status. */
export class FakeLauncherLink implements LauncherLink {
  readonly sent: BotToLauncher[] = [];
  private readonly listeners = new Set<(s: LauncherUpdateStatus) => void>();
  private readonly stopListeners = new Set<() => void>();
  private last: LauncherUpdateStatus | undefined;

  constructor(readonly connected = true) {}

  requestUpdate(): boolean {
    return this.push({ type: "update-request" });
  }
  requestRollback(): boolean {
    return this.push({ type: "rollback-request" });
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
  close(): void {
    this.listeners.clear();
    this.stopListeners.clear();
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
