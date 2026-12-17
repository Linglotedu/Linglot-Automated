export type BusLogger = {
  warn(obj: Record<string, unknown>, msg?: string): void;
  error(obj: Record<string, unknown>, msg?: string): void;
};

type Entry = { name: string; fn: (e: never) => void | Promise<void> };

/** Typed in-process event bus. Packs extend the event map by intersection: `EventBus<CoreEvents & MyEvents>`. */
export class EventBus<E extends Record<string, unknown>> {
  private readonly handlers = new Map<keyof E, Entry[]>();

  constructor(private readonly logger?: BusLogger) {}

  on<K extends keyof E>(key: K, fn: (e: E[K]) => void | Promise<void>): () => void {
    const entry: Entry = { name: fn.name || "anonymous", fn: fn };
    const list = this.handlers.get(key) ?? [];
    list.push(entry);
    this.handlers.set(key, list);
    return () => {
      const current = this.handlers.get(key);
      if (!current) return;
      const i = current.indexOf(entry);
      if (i !== -1) current.splice(i, 1);
    };
  }

  /** Runs the handlers one after another. A throwing handler is logged and does not stop the rest. */
  async emit<K extends keyof E>(key: K, event: E[K]): Promise<void> {
    for (const entry of [...(this.handlers.get(key) ?? [])]) {
      try {
        await (entry.fn as (e: E[K]) => void | Promise<void>)(event);
      } catch (err) {
        if (this.logger) this.logger.error({ event: String(key), handler: entry.name, err }, "event handler failed");
        else console.error(`event handler failed: ${String(key)} / ${entry.name}`, err);
      }
    }
  }
}
