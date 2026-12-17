import type { Archive } from "../archive/archive.js";
import type { Channel, OutgoingMessage, SentRef } from "../channel/channel.js";
import type { Clock } from "../time/clock.js";
import type { Directory } from "../directory/directory.js";
import type { EventBus } from "../events/bus.js";
import type { CoreEvents } from "../events/types.js";
import type { SettingsRegistry } from "../settings/settings.js";
import type { Audience, Limiter } from "./limiter.js";
import type { Outbox, OutboxItem } from "./outbox.js";
import type { OutboxSettings } from "./settings.js";

export type DispatcherDeps = {
  outbox: Outbox;
  limiter: Limiter;
  channel: Channel;
  directory: Pick<Directory, "group" | "rolesOf">;
  archive: Pick<Archive, "recordSent">;
  bus: Pick<EventBus<CoreEvents>, "emit">;
  settings: SettingsRegistry;
  clock: Clock;
  /** Returns a number in [0, 1). Injected so tests are deterministic. */
  random: () => number;
  logger?: { warn(obj: Record<string, unknown>, msg?: string): void };
  /** In test mode: the only threads the outbox may send to. Anything else is skipped. */
  allowedThreads?: () => ReadonlySet<string> | undefined;
};

export type TickResult = { sent: boolean; /** When something may become sendable, if known. */ nextAt?: Date };

type Inspection = { skip: string } | { audience: Audience };

const IDLE_POLL_MS = 30_000;

/** The one place that talks to the channel's send. Sends one item at a time, highest priority first. */
export class Dispatcher {
  private loop: Promise<void> | undefined;
  private stopping = false;
  private busy = false;
  private wakeUp: (() => void) | undefined;
  private stopSignal: (() => void) | undefined;
  private stopped = new Promise<void>((resolve) => { this.stopSignal = resolve; });
  private unsubscribe: (() => void) | undefined;

  constructor(private readonly d: DispatcherDeps) {}

  start(): void {
    if (this.loop) return;
    this.stopping = false;
    this.stopped = new Promise<void>((resolve) => { this.stopSignal = resolve; });
    this.d.outbox.recoverInterrupted();
    this.unsubscribe = this.d.outbox.onChange(() => this.wakeUp?.());
    this.loop = this.run();
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.stopSignal?.();
    this.wakeUp?.();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    await this.loop;
    this.loop = undefined;
  }

  /** Looks at the queue once and sends at most one item (after the random pause). */
  async tick(): Promise<TickResult> {
    if (this.busy) return { sent: false };
    this.busy = true;
    try {
      return await this.once();
    } finally {
      this.busy = false;
    }
  }

  private async run(): Promise<void> {
    while (!this.stopping) {
      let result: TickResult = { sent: false };
      try {
        result = await this.tick();
      } catch (err) {
        this.d.logger?.warn({ err: err instanceof Error ? err.message : String(err) }, "outbox tick failed");
      }
      if (this.stopping) break;
      if (result.sent) continue;
      const now = this.d.clock.now();
      const idle = new Date(now.getTime() + IDLE_POLL_MS);
      const minimum = new Date(now.getTime() + 1000);
      let target = result.nextAt && result.nextAt.getTime() < idle.getTime() ? result.nextAt : idle;
      if (target.getTime() < minimum.getTime()) target = minimum;
      await this.waitUntil(target);
    }
  }

  private waitUntil(at: Date): Promise<void> {
    return new Promise((resolve) => {
      const cancel = this.d.clock.setTimer(at, () => resolve());
      this.wakeUp = () => {
        cancel();
        this.wakeUp = undefined;
        resolve();
      };
    });
  }

  private settings(): OutboxSettings {
    return this.d.settings.effective<OutboxSettings>("outbox");
  }

  private inspect(item: OutboxItem): Inspection {
    const allowed = this.d.allowedThreads?.();
    if (allowed && !allowed.has(item.threadId)) return { skip: "thread not on the test allow-list" };
    if (item.threadKind === "user") {
      return { audience: this.d.directory.rolesOf(item.threadId).length > 0 ? "staff" : "family" };
    }
    const group = this.d.directory.group(item.threadId);
    if (!group) return { skip: "group unknown" };
    if (!group.active) return { skip: "group inactive" };
    if (group.kind === "private" && !group.confirmed) return { skip: "group not confirmed" };
    if (group.kind === "control" || group.kind === "test") return { audience: "control" };
    if (group.kind === "staff") return { audience: "staff" };
    return { audience: "family" };
  }

  private skip(item: OutboxItem, reason: string): void {
    this.d.outbox.update(item.id, { state: "skipped", reason });
    void this.d.bus.emit("send.skipped", { outboxId: item.id, reason });
  }

  private async flagLate(now: Date): Promise<void> {
    for (const item of this.d.outbox.queued()) {
      if (item.deadline && item.deadline.getTime() < now.getTime() && !item.lateEmitted) {
        this.d.outbox.update(item.id, { lateEmitted: true });
        await this.d.bus.emit("send.late", { outboxId: item.id, reason: item.reason ?? "past its deadline" });
      }
    }
  }

  private async once(): Promise<TickResult> {
    const now = this.d.clock.now();
    await this.flagLate(now);

    let nextAt: Date | undefined;
    const wakeAt = (at: Date): void => {
      if (!nextAt || at.getTime() < nextAt.getTime()) nextAt = at;
    };
    let chosen: { item: OutboxItem; audience: Audience } | undefined;

    for (const item of this.d.outbox.queued()) {
      const view = this.inspect(item);
      if ("skip" in view) {
        this.skip(item, view.skip);
        continue;
      }
      const earlier = this.d.outbox.earlierParts(item);
      if (earlier === "broken") {
        this.skip(item, "an earlier part was not sent");
        continue;
      }
      if (earlier === "pending") continue;
      const dueAt = [item.notBefore, item.nextAttemptAt].filter((x): x is Date => x !== undefined).sort((a, b) => b.getTime() - a.getTime())[0];
      if (dueAt && dueAt.getTime() > now.getTime()) {
        wakeAt(dueAt);
        continue;
      }
      const verdict = this.d.limiter.canSend(item.threadId, view.audience, now, item.purpose);
      if (!verdict.ok) {
        if (item.reason !== verdict.reason) this.d.outbox.update(item.id, { reason: verdict.reason });
        wakeAt(verdict.retryAt);
        continue;
      }
      chosen = { item, audience: view.audience };
      break;
    }
    if (!chosen) return nextAt ? { sent: false, nextAt } : { sent: false };
    return this.send(chosen.item.id);
  }

  /** Waits the random pause, checks again, then sends. */
  private async send(id: string): Promise<TickResult> {
    const s = this.settings();
    const jitterMs = (s.jitterMinSeconds + this.d.random() * Math.max(0, s.jitterMaxSeconds - s.jitterMinSeconds)) * 1000;
    await Promise.race([this.d.clock.sleep(jitterMs), this.stopped]);
    if (this.stopping) return { sent: false };

    const now = this.d.clock.now();
    const item = this.d.outbox.get(id);
    if (!item || item.state !== "queued") return { sent: false, nextAt: now };
    const view = this.inspect(item);
    if ("skip" in view) {
      this.skip(item, view.skip);
      return { sent: false, nextAt: now };
    }
    const verdict = this.d.limiter.canSend(item.threadId, view.audience, now, item.purpose);
    if (!verdict.ok) {
      this.d.outbox.update(item.id, { reason: verdict.reason });
      return { sent: false, nextAt: verdict.retryAt };
    }

    this.d.outbox.update(item.id, { state: "sending", reason: null });
    let sentRef: SentRef;
    try {
      if (item.purpose === "reaction" && item.reaction) {
        await this.d.channel.react(item.reaction.ref, item.reaction.emoji);
        sentRef = { msgId: item.reaction.ref.msgId, at: this.d.clock.now() };
      } else {
        sentRef = await this.d.channel.send(item.message);
      }
    } catch (err) {
      await this.failed(item, err);
      return { sent: false, nextAt: now };
    }

    this.d.outbox.markSent(item.id, sentRef);
    this.d.limiter.recordSend(item.threadId, sentRef.at, item.purpose);
    if (item.purpose !== "reaction") this.archive(item, view.audience, sentRef);
    await this.d.bus.emit("send.done", { outboxId: item.id, sentRef });
    return { sent: true };
  }

  private archive(item: OutboxItem, audience: Audience, sentRef: SentRef): void {
    const m: OutgoingMessage = item.message;
    try {
      this.d.archive.recordSent(
        {
          threadId: item.threadId,
          threadKind: item.threadKind,
          ...(m.text !== undefined ? { text: m.text } : {}),
          attachmentCount: (m.images?.length ?? 0) + (m.files?.length ?? 0),
          sentRef,
          outboxId: item.id,
        },
        { storeText: audience !== "family" },
      );
    } catch (err) {
      // The message is already out; never retry because the archive failed.
      this.d.logger?.warn({ outboxId: item.id, err: err instanceof Error ? err.message : String(err) }, "could not archive a sent message");
    }
  }

  private async failed(item: OutboxItem, err: unknown): Promise<void> {
    const attempts = item.attempts + 1;
    const delays = this.settings().retryMinutes;
    const detail = err instanceof Error ? err.name : "error";
    this.d.logger?.warn({ outboxId: item.id, threadId: item.threadId, attempts, err: detail }, "send failed");
    const delay = delays[attempts - 1];
    if (delay !== undefined) {
      this.d.outbox.update(item.id, {
        state: "queued",
        attempts,
        reason: "send failed, will retry",
        nextAttemptAt: new Date(this.d.clock.now().getTime() + delay * 60_000),
      });
      return;
    }
    this.d.outbox.update(item.id, { state: "failed", attempts, reason: "send failed" });
    await this.d.bus.emit("alert.raised", {
      level: "warn",
      key: `send-failed:${item.threadId}`,
      titleVi: "Không gửi được tin nhắn",
      detailVi: `Tin nhắn tới cuộc trò chuyện ${item.threadId} (chức năng ${item.feature}) không gửi được sau ${attempts} lần thử.`,
    });
  }
}
