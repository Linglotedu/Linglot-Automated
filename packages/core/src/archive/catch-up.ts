import type { Channel, IncomingEvent, OldMessagesPage } from "../channel/channel.js";
import type { ConnectionLog } from "../outbox/connection-log.js";
import type { Clock } from "../time/clock.js";

const LOOK_EVERY_MS = 60_000;
/** After a connection: time for the gap to be noted. */
const ASK_AFTER_MS = 5_000;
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
  channel: Pick<Channel, "status" | "onStatus" | "oldMessages" | "recent">;
  groups: () => { zaloId: string }[];
  /** Hands one chat's missed messages on, oldest first (`Pipeline.catchUp`). */
  deliver: (events: IncomingEvent[]) => Promise<void>;
  /** On record already. */
  known: (e: IncomingEvent) => boolean;
  log: { info(o: object, msg: string): void; warn(o: object, msg: string): void };
};

/**
 * Reads what was written while the bot was off or Zalo was disconnected: at once the newest of all chats in one go, then, unless that was
 * all there is, the groups one after the other. Nothing is read on a first install (there is no last connection), and the first refusal ends the reading of the
 * groups; it is tried again half an hour later without that group, at most three times.
 */
export class CatchUp {
  private cancel: (() => void) | undefined;
  private stopped = true;
  private lastReading: Date | undefined;
  private refusals = 0;
  private readonly refused = new Set<string>();
  private cancelAsk: (() => void) | undefined;
  private unwatch: (() => void) | undefined;
  /** The connection the newest messages were asked for in. */
  private askedIn: number | undefined;
  /** The same while the answer is still to come: it may leave nothing to read in the groups. */
  private asking: number | undefined;

  constructor(private readonly d: Deps) {}

  start(): void {
    this.stopped = false;
    this.arm();
    this.unwatch = this.d.channel.onStatus?.(() => this.askSoon());
    this.askSoon();
  }

  stop(): void {
    this.stopped = true;
    this.cancel?.();
    this.cancelAsk?.();
    this.unwatch?.();
  }

  private askSoon(): void {
    const connection = this.d.channel.status().since?.getTime();
    if (!this.ready() || !this.d.channel.recent || connection === undefined || connection === this.askedIn) return;
    this.askedIn = this.asking = connection;
    this.cancelAsk?.();
    this.cancelAsk = this.d.clock.setTimer(new Date(this.d.clock.now().getTime() + ASK_AFTER_MS), () => {
      void this.askRecent()
        .catch((err: unknown) => this.d.log.warn({ err: err instanceof Error ? err.message : String(err) }, "Zalo did not give the newest messages"))
        .finally(() => {
          if (this.asking === connection) this.asking = undefined;
        });
    });
  }

  /** How far back Zalo's own answer reaches is not known, so the groups are read as well; both say what they found. */
  private async askRecent(): Promise<void> {
    const missed = this.d.link.missedSince();
    if (missed === undefined || !this.ready() || !this.d.channel.recent) return;
    const now = this.d.clock.now();
    const from = this.since(missed);
    const { events, whole } = await this.d.channel.recent(from);
    const got = events.sort((a, b) => a.at.getTime() - b.at.getTime());
    const found = whole ? got : got.filter((e) => e.at.getTime() >= from.getTime());
    const inGroups = got.filter((e) => e.kind === "message" && e.threadKind === "group");
    const unknown = (kind: IncomingEvent["kind"]): number => found.filter((e) => e.kind === kind && !this.d.known(e)).length;
    this.d.log.info(
      { missedSince: missed.toISOString(), whole, got: got.length, found: found.length, groupMessages: inGroups.length, oldestInGroups: inGroups[0]?.at.toISOString(), unknownMessages: unknown("message"), unknownHearts: unknown("reaction") },
      "the newest messages of all chats",
    );
    for (const chat of Map.groupBy(found, (e) => e.threadId).values()) {
      if (this.stopped) return;
      await this.d.deliver(chat);
    }
    if (whole && this.ready()) this.finish(now);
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
    if (!this.ready() || this.asking !== undefined || !this.d.channel.oldMessages) return;
    const now = this.d.clock.now();
    if (this.lastReading !== undefined && now.getTime() - this.lastReading.getTime() < BETWEEN_READINGS_MS) return;
    const missed = this.d.link.missedSince();
    if (missed === undefined) return;
    this.lastReading = now;
    const from = this.since(missed);
    const groups = this.d.groups().filter((g) => !this.refused.has(g.zaloId));
    let messages = 0;
    let unknown = 0;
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
      unknown += events.filter((e) => !this.d.known(e)).length;
      if (events.length > 0) await this.d.deliver(events);
      if (this.stopped) return;
    }
    this.finish(now);
    this.d.log.info({ groups: groups.length, messages, unknown, from: from.toISOString() }, "the messages missed while disconnected were read");
  }

  private since(missed: Date): Date {
    return new Date(Math.max(missed.getTime() - MARGIN_MS, this.d.clock.now().getTime() - MAX_BACK_MS));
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
