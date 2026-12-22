import type { Channel, IncomingEvent, OldMessagesPage } from "../channel/channel.js";
import type { ConnectionLog } from "../outbox/connection-log.js";
import type { Clock } from "../time/clock.js";

const LOOK_EVERY_MS = 60_000;
/** Between two requests: as slow as a person opening one chat after the other. */
const PAUSE_MS = 3_000;
/** A connection that keeps dropping does not read all groups each time. */
const BETWEEN_READINGS_MS = 30 * 60_000;
/** The connection may have been dead for a moment before anybody noticed. */
const MARGIN_MS = 2 * 60_000;
const MAX_BACK_MS = 3 * 86_400_000;
const MAX_PAGES_PER_GROUP = 10;
const MAX_REFUSALS = 3;

type Deps = {
  link: Pick<ConnectionLog, "missedSince" | "caughtUp">;
  clock: Clock;
  channel: Pick<Channel, "status" | "oldMessages">;
  groups: () => { zaloId: string }[];
  /** Hands one group's missed messages on, oldest first (`Pipeline.catchUp`). */
  deliver: (events: IncomingEvent[]) => Promise<void>;
  log: { info(o: object, msg: string): void; warn(o: object, msg: string): void };
};

/**
 * Reads what was written in the groups while the PC was off or Zalo was disconnected, one group after the other. Nothing is
 * read on a first install (there is no last connection), and the first refusal ends the reading; it is tried again half an
 * hour later without that group, at most three times. Zalo gives no such list for direct messages.
 */
export class CatchUp {
  private cancel: (() => void) | undefined;
  private stopped = true;
  private lastReading: Date | undefined;
  private refusals = 0;
  private readonly refused = new Set<string>();

  constructor(private readonly d: Deps) {}

  start(): void {
    this.stopped = false;
    this.arm();
  }

  stop(): void {
    this.stopped = true;
    this.cancel?.();
  }

  private arm(): void {
    this.cancel = this.d.clock.setTimer(new Date(this.d.clock.now().getTime() + LOOK_EVERY_MS), () => {
      void this.look()
        .catch((err: unknown) => this.d.log.warn({ err: err instanceof Error ? err.message : String(err) }, "reading the missed messages failed"))
        .finally(() => {
          if (!this.stopped) this.arm();
        });
    });
  }

  private readonly ready = (): boolean => !this.stopped && this.d.channel.status().connected;

  private async look(): Promise<void> {
    if (!this.ready() || !this.d.channel.oldMessages) return;
    const now = this.d.clock.now();
    if (this.lastReading !== undefined && now.getTime() - this.lastReading.getTime() < BETWEEN_READINGS_MS) return;
    const missed = this.d.link.missedSince();
    if (missed === undefined) return;
    this.lastReading = now;
    const from = new Date(Math.max(missed.getTime() - MARGIN_MS, now.getTime() - MAX_BACK_MS));
    const groups = this.d.groups().filter((g) => !this.refused.has(g.zaloId));
    let messages = 0;
    for (const [i, { zaloId }] of groups.entries()) {
      if (i > 0) await this.d.clock.sleep(PAUSE_MS);
      if (!this.ready()) return; // read again from the start once the connection is back; what is known is not taken twice
      let events: IncomingEvent[] | undefined;
      try {
        events = await this.missedIn(zaloId, from);
      } catch (err) {
        if (!this.ready()) return;
        this.refused.add(zaloId);
        this.refusals++;
        this.d.log.warn({ groupId: zaloId, refusals: this.refusals, err: err instanceof Error ? err.message : String(err) }, "Zalo did not give a group's missed messages; the reading stops");
        if (this.refusals >= MAX_REFUSALS) this.finish(now);
        return;
      }
      if (events === undefined || !this.ready()) return;
      messages += events.length;
      if (events.length > 0) await this.d.deliver(events);
      if (this.stopped) return;
    }
    this.finish(now);
    this.d.log.info({ groups: groups.length, messages, from: from.toISOString() }, "the messages missed while disconnected were read");
  }

  private finish(from: Date): void {
    this.d.link.caughtUp(from);
    this.refusals = 0;
    this.refused.clear();
  }

  /** One group's messages since `from`, oldest first; undefined when the connection went away. */
  private async missedIn(groupId: string, from: Date): Promise<IncomingEvent[] | undefined> {
    const found: IncomingEvent[] = [];
    let next: OldMessagesPage["next"];
    for (let page = 0; page < MAX_PAGES_PER_GROUP; page++) {
      if (page > 0) await this.d.clock.sleep(PAUSE_MS);
      if (!this.ready() || !this.d.channel.oldMessages) return undefined;
      const got = await this.d.channel.oldMessages(groupId, next);
      found.push(...got.messages.filter((m) => m.at.getTime() >= from.getTime()));
      next = got.next;
      if (next === undefined || got.messages.some((m) => m.at.getTime() < from.getTime())) break;
    }
    return found.sort((a, b) => a.at.getTime() - b.at.getTime());
  }
}
