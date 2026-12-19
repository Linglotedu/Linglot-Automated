import type { Channel, ThreadKind } from "../channel/channel.js";
import type { Logger } from "../log/logger.js";
import type { Clock } from "../time/clock.js";

export type TypingDeps = {
  channel: Pick<Channel, "typing">;
  /** Dispatcher.typingAllowed: no typing while held or stopped, off the test allow-list, or toward families in quiet hours. */
  allowed: (threadId: string, threadKind: ThreadKind) => boolean;
  clock: Pick<Clock, "now" | "setTimer">;
  log: Pick<Logger, "info">;
  /** How often the bubble is refreshed while a reply takes long, and the least gap between two events in one thread. */
  refreshMs?: number;
  /** Never shows the bubble longer than this for one reply. */
  maxMs?: number;
};

const REFRESH_MS = 4000;
const MAX_MS = 30_000;

/**
 * Zalo's typing bubble while Linglot prepares a reply to someone who addressed it. Best effort: a failure is logged at
 * info and forgotten (never retried, never thrown), and one thread gets at most one event every `refreshMs`.
 */
export class TypingIndicator {
  private readonly last = new Map<string, number>();

  constructor(private readonly d: TypingDeps) {}

  /** Shows the bubble in the thread until the returned function is called (or `maxMs` passes). Never throws. */
  start(threadId: string, threadKind: ThreadKind): () => void {
    if (this.d.channel.typing === undefined) return () => undefined;
    const refresh = this.d.refreshMs ?? REFRESH_MS;
    const until = this.d.clock.now().getTime() + (this.d.maxMs ?? MAX_MS);
    let stopped = false;
    let cancel: (() => void) | undefined;
    const tick = (): void => {
      if (stopped) return;
      this.ping(threadId, threadKind, refresh);
      const next = this.d.clock.now().getTime() + refresh;
      if (next < until) cancel = this.d.clock.setTimer(new Date(next), tick);
    };
    tick();
    return () => {
      stopped = true;
      cancel?.();
    };
  }

  private ping(threadId: string, threadKind: ThreadKind, gap: number): void {
    const now = this.d.clock.now().getTime();
    const prev = this.last.get(threadId);
    if (prev !== undefined && now - prev < gap) return;
    let ok = false;
    try {
      ok = this.d.allowed(threadId, threadKind);
    } catch {
      ok = false;
    }
    if (!ok) return;
    this.last.set(threadId, now);
    if (this.last.size > 500) for (const [k, at] of this.last) if (now - at > 60_000) this.last.delete(k);
    try {
      void this.d.channel.typing?.(threadId, threadKind).catch((err: unknown) => this.failed(threadId, err));
    } catch (err) {
      this.failed(threadId, err);
    }
  }

  private failed(threadId: string, err: unknown): void {
    this.d.log.info({ threadId, err: err instanceof Error ? err.message : String(err) }, "typing indicator not shown");
  }
}
