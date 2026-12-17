import type { Clock } from "@linglot/core";

export const RAW_CACHE_TTL_MS = 7 * 24 * 3600_000;
export const RAW_CACHE_MAX = 5000;

type Entry = { raw: unknown; at: number };

/**
 * The last 7 days (at most 5000) of raw zca-js messages by msgId. Zalo wants the original message back
 * to quote it, and the platform only keeps a MessageRef.
 */
export class RawMessageCache {
  private readonly entries = new Map<string, Entry>();
  private readonly waiters = new Map<string, Set<() => void>>();

  constructor(
    private readonly clock: Clock,
    private readonly max = RAW_CACHE_MAX,
    private readonly ttlMs = RAW_CACHE_TTL_MS,
  ) {}

  put(msgId: string, raw: unknown): void {
    this.entries.delete(msgId); // re-insert so the Map stays ordered by time
    this.entries.set(msgId, { raw, at: this.clock.now().getTime() });
    this.prune();
    const waiting = this.waiters.get(msgId);
    if (waiting) {
      this.waiters.delete(msgId);
      for (const wake of waiting) wake();
    }
  }

  get(msgId: string): unknown {
    const e = this.entries.get(msgId);
    if (e === undefined) return undefined;
    if (this.clock.now().getTime() - e.at > this.ttlMs) {
      this.entries.delete(msgId);
      return undefined;
    }
    return e.raw;
  }

  /** Resolves true when `msgId` is (or becomes) cached within `ms`, false on timeout. */
  async waitFor(msgId: string, ms: number): Promise<boolean> {
    if (this.get(msgId) !== undefined) return true;
    let wake!: () => void;
    const arrived = new Promise<true>((resolve) => {
      wake = () => resolve(true);
      const set = this.waiters.get(msgId) ?? new Set();
      set.add(wake);
      this.waiters.set(msgId, set);
    });
    const timedOut = this.clock.sleep(ms).then(() => false as const);
    const result = await Promise.race([arrived, timedOut]);
    if (!result) this.waiters.get(msgId)?.delete(wake);
    return result;
  }

  get size(): number {
    return this.entries.size;
  }

  private prune(): void {
    const cutoff = this.clock.now().getTime() - this.ttlMs;
    for (const [id, e] of this.entries) {
      if (this.entries.size <= this.max && e.at >= cutoff) break;
      this.entries.delete(id);
    }
  }
}
