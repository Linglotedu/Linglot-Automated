import type { Archive } from "../archive/archive.js";
import { ChannelSendError, NOT_PINNED, SHOWN_TO_NOBODY, type Channel, type OutgoingMessage, type SentRef } from "../channel/channel.js";
import type { Clock } from "../time/clock.js";
import { inQuietHours, vnParts } from "../time/vn-time.js";
import type { Directory } from "../directory/directory.js";
import type { EventBus } from "../events/bus.js";
import type { CoreEvents } from "../events/types.js";
import type { SettingsRegistry } from "../settings/settings.js";
import { audienceOf } from "./audience.js";
import { REFUSAL_TEXT, ZOOM_ATTENDANCE, type Refusal } from "./gate.js";
import { isConversation, type Audience, type Limiter } from "./limiter.js";
import { UNPINNED, UNSEEN, type Outbox, type OutboxItem } from "./outbox.js";
import type { ConnectionLog } from "./connection-log.js";
import { REPLY_GAP_MS, type OutboxSettings } from "./settings.js";

type DispatcherDeps = {
  outbox: Outbox;
  limiter: Limiter;
  channel: Channel;
  directory: Pick<Directory, "group" | "rolesOf">;
  /** The rules on where the account may write (`refusalOf`), asked again before each send. Without it only an unconfirmed private group is refused. */
  refusalOf?: (m: { threadId: string; threadKind: "user" | "group"; feature?: string }) => Refusal | undefined;
  archive: Pick<Archive, "recordSent">;
  bus: Pick<EventBus<CoreEvents>, "emit">;
  settings: SettingsRegistry;
  clock: Clock;
  /** Returns a number in [0, 1). Injected so tests are deterministic. */
  random: () => number;
  /** The control and test groups the admin pinned. Only these two count as "control" for quiet hours and archiving. */
  pinned?: () => { controlGroupId?: string; testGroupId?: string };
  logger?: { warn(obj: Record<string, unknown>, msg?: string): void };
  /** In test mode: the only threads the outbox may send to. Anything else is skipped. */
  allowedThreads?: () => ReadonlySet<string> | undefined;
  /** The last connection, kept over a restart. Without it only a disconnect while running is known. */
  link?: Pick<ConnectionLog, "connected">;
};

type TickResult = { sent: boolean; /** When something may become sendable, if known. */ nextAt?: Date };

type Inspection = { skip: string } | { audience: Audience };

const IDLE_POLL_MS = 30_000;
const WRITE_TRIES = 3;
const WRITE_WAIT_MS = 100;
const FAILURES_BEFORE_PAUSE = 3;
/**
 * Refusals in a row from this many different chats mean the service refuses the account itself. A chat that refuses for
 * its own reasons (the bot left it, a person blocks strangers) repeats one id, so it never reaches the count alone.
 */
const REFUSAL_CHATS_BEFORE_HOLD = 3;
/** While held, one probe to the control group after this long, then again after twice as long each time it is refused. */
const ACCOUNT_PROBE_FIRST_MS = 30 * 60_000;
const ACCOUNT_PROBE_MAX_MS = 4 * 3_600_000;
const ACCOUNT_HOLD_VI = "Zalo đang từ chối gửi tin từ tài khoản Linglot, nên bot đã ngừng gửi mọi tin để tài khoản không bị khoá. Sau 30 phút bot thử gửi một tin vào nhóm điều khiển; nếu được, bot tự gửi lại như thường.";
const ACCOUNT_HOLD_EN = "Zalo is refusing sends from the Linglot account, so the bot has stopped sending anything to keep the account from being locked. After 30 minutes the bot tries one message to the control group; if it goes through, the bot sends again as usual.";
const PROBE_TEXT = "Tin thử: kiểm tra gửi lại sau khi Zalo từ chối gửi tin. / Test message: checking that sending works again after Zalo refused messages.";
/**
 * After a disconnect, a reply or a deadline-bound message that became due while the channel was down is dropped once it
 * is this late (past its deadline, or past the time it became due): an answer two hours later only confuses. Other
 * messages (nudges, batches) are dropped when they became due on an earlier Vietnam day. A family's message that
 * was already waiting when the connection went is dropped too when it became too late in between. The bot being off counts
 * as a disconnect. Broadcast items are never dropped here: the broadcast has its own expiry.
 */
const STALE_REPLY_MS = 2 * 3_600_000;
const STALE_AFTER_DISCONNECT = "stale after disconnect";
const PAST_DEADLINE = "past its deadline";
const CHANNEL_DISCONNECTED = "channel disconnected";
/** The reason on a row held by "dừng gửi" / "stop sending". */
const SENDING_STOPPED = "sending stopped";

const vnDay = (d: Date): string => {
  const p = vnParts(d);
  return `${p.y}-${p.m}-${p.d}`;
};

/**
 * The one place that talks to the channel's send. Sends one item at a time, highest priority first.
 * Only one Dispatcher may run per database; the exclusive `bot.lock` guarantees one bot process per machine.
 */
export class Dispatcher {
  private loop: Promise<void> | undefined;
  private stopping = false;
  private busy = false;
  private dirty = false;
  private wakeUp: (() => void) | undefined;
  private stopSignal: (() => void) | undefined;
  private stopped = new Promise<void>((resolve) => { this.stopSignal = resolve; });
  private unsubscribe: (() => void) | undefined;
  private familyHold: string | undefined;
  private familyHoldEn: string | undefined;
  private failureStreak = 0;
  /** The chats of the refusals in a row since the last send that went through. */
  private refusals: string[] = [];
  private accountHeld = false;
  /** While held: when the next probe to the control group is due, and the wait after that one if it is refused. */
  private probeAt: Date | undefined;
  private probeWaitMs = ACCOUNT_PROBE_FIRST_MS;
  private pausedUntil: Date | undefined;
  /** Messages the channel accepted but whose row could not be written yet: id to SentRef. */
  private readonly unrecorded = new Map<string, SentRef | undefined>();
  private unwatchChannel: (() => void) | undefined;
  /** When the channel was first seen disconnected; cleared (after dropping stale items) once it is back. */
  private offlineSince: Date | undefined;

  constructor(private readonly d: DispatcherDeps) {}

  start(): void {
    if (this.loop) return;
    this.stopping = false;
    this.stopped = new Promise<void>((resolve) => { this.stopSignal = resolve; });
    const uncertain = this.d.outbox.recoverInterrupted();
    if (uncertain.length > 0) {
      void this.d.bus.emit("alert.raised", {
        level: "warn",
        key: "send-interrupted",
        titleVi: "Có tin nhắn đang gửi dở khi bot dừng",
        detailVi: `${uncertain.length} tin nhắn không rõ đã gửi hay chưa, nên bot không gửi lại. Hãy kiểm tra trong nhóm.`,
        titleEn: "Messages were being sent when the bot stopped",
        detailEn: `For ${uncertain.length} message(s) it is unknown whether they went out, so the bot does not send them again. Please check in the group.`,
      });
    }
    this.unsubscribe = this.d.outbox.onChange(() => {
      this.dirty = true;
      this.wakeUp?.();
    });
    // While the channel is down nothing is attempted; a reconnect wakes the loop (the idle poll is the fallback).
    this.unwatchChannel = this.d.channel.onStatus?.((s) => {
      if (!s.connected) {
        this.offlineSince ??= this.d.clock.now();
        return;
      }
      this.dirty = true;
      this.wakeUp?.();
    });
    this.loop = this.run();
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.stopSignal?.();
    this.wakeUp?.();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.unwatchChannel?.();
    this.unwatchChannel = undefined;
    await this.loop;
    this.loop = undefined;
  }

  /**
   * Clock-sanity hold: while a reason is set, family sends stay queued (quiet hours cannot be trusted when the
   * machine's clock is wrong). Control and staff sends go on. `null` releases the hold.
   */
  holdFamily(reason: string | null, reasonEn?: string): void {
    const next = reason ?? undefined;
    this.familyHoldEn = next === undefined ? undefined : (reasonEn ?? next);
    if (next === this.familyHold) return;
    this.familyHold = next;
    if (next === undefined) {
      this.dirty = true;
      this.wakeUp?.();
    }
  }

  /**
   * Why every send is held (the service refuses the account), or undefined. Lifted by a probe to the control group that
   * goes through, by `liftSendHold` ("tiếp tục gửi" after its approval), or by a restart.
   */
  sendHoldReason(): { vi: string; en: string } | undefined {
    return this.accountHeld ? { vi: ACCOUNT_HOLD_VI, en: ACCOUNT_HOLD_EN } : undefined;
  }

  /**
   * May the account show "typing…" in this thread now? Only where a reply could go out at once: never while the account
   * is held or sending is stopped ("dừng gửi"), never to a thread the test allow-list or the group rules would skip, and
   * never toward families during quiet hours or the clock-sanity hold. A typing event is not a send: no limit counts it.
   */
  typingAllowed(threadId: string, threadKind: "user" | "group"): boolean {
    if (this.accountHeld || this.settings().paused) return false;
    const seen = this.inspect({ threadId, threadKind });
    if ("skip" in seen) return false;
    if (seen.audience === "family") {
      const s = this.settings();
      if (this.familyHold !== undefined || inQuietHours(this.d.clock.now(), s.quietStart, s.quietEnd)) return false;
    }
    return true;
  }

  /**
   * Could a reply to this thread go out now? Like `typingAllowed`, but "dừng gửi" still lets the account answer in the
   * control group and in direct messages to staff, as the outbox does. A conversation is answered now or not at all.
   */
  speakable(threadId: string, threadKind: "user" | "group"): boolean {
    if (!this.settings().paused) return this.typingAllowed(threadId, threadKind);
    if (this.accountHeld) return false;
    const seen = this.inspect({ threadId, threadKind });
    return "audience" in seen && (threadId === this.d.pinned?.().controlGroupId || (threadKind === "user" && seen.audience === "staff"));
  }

  /** Lifts the account hold ("tiếp tục gửi" after its approval). False when nothing was held. */
  liftSendHold(): boolean {
    if (!this.accountHeld) return false;
    this.releaseHold();
    return true;
  }

  private releaseHold(): void {
    this.accountHeld = false;
    this.probeAt = undefined;
    this.probeWaitMs = ACCOUNT_PROBE_FIRST_MS;
    this.refusals = [];
    this.dirty = true;
    this.wakeUp?.();
  }

  /** The current clock-sanity hold reason, if any. */
  familyHoldReason(): string | undefined {
    return this.familyHold;
  }

  /** The same reason in English. */
  familyHoldReasonEn(): string | undefined {
    return this.familyHoldEn;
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
      this.dirty = false;
      let result: TickResult = { sent: false };
      try {
        result = await this.tick();
      } catch (err) {
        this.d.logger?.warn({ err: err instanceof Error ? err.message : String(err) }, "outbox tick failed");
      }
      if (this.stopping) break;
      if (result.sent || this.dirty) continue;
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

  private inspect(item: Pick<OutboxItem, "threadId" | "threadKind"> & { feature?: string }): Inspection {
    const allowed = this.d.allowedThreads?.();
    if (allowed && !allowed.has(item.threadId)) return { skip: "thread not on the test allow-list" };
    if (item.threadKind === "group") {
      const group = this.d.directory.group(item.threadId);
      if (!group) return { skip: "group unknown" };
      if (!group.active) return { skip: "group inactive" };
      if (group.kind === "private" && !group.confirmed) return { skip: REFUSAL_TEXT["not-confirmed"].reason };
      const refused = this.d.refusalOf?.(item);
      if (refused !== undefined) return { skip: REFUSAL_TEXT[refused].reason };
    }
    const audience = audienceOf(item.threadId, item.threadKind, {
      directory: this.d.directory, staffRoles: () => this.settings().staffRoles, ...(this.d.pinned ? { pinned: this.d.pinned } : {}),
    });
    return audience ? { audience } : { skip: "group unknown" };
  }

  /** True (and the row's reason updated) when the clock-sanity hold keeps this family send queued. */
  private heldForClock(item: OutboxItem, audience: Audience): boolean {
    if (this.familyHold === undefined || audience !== "family") return false;
    const reason = `clock check hold: ${this.familyHold}`;
    if (item.reason !== reason) this.d.outbox.update(item.id, { reason });
    return true;
  }

  /**
   * True (and the row's reason updated) while sending is stopped ("dừng gửi"): only the pinned control group and direct
   * messages to staff still go out, so the people who stopped it can read the bot and approve "tiếp tục gửi".
   */
  private heldForStop(item: OutboxItem, audience: Audience): boolean {
    if (!this.settings().paused) return false;
    if (item.threadId === this.d.pinned?.().controlGroupId) return false;
    if (item.threadKind === "user" && audience === "staff") return false;
    if (item.reason !== SENDING_STOPPED) this.d.outbox.update(item.id, { reason: SENDING_STOPPED });
    return true;
  }

  /** A family never reads a message after its deadline, nor do the teachers read old attendance, also when the feature that sent it does not take it back. */
  private expired(item: OutboxItem, audience: Audience, now: Date): boolean {
    return (audience === "family" || item.feature === ZOOM_ATTENDANCE) && item.deadline !== undefined && item.deadline.getTime() < now.getTime();
  }

  private skip(item: OutboxItem, reason: string): void {
    this.d.outbox.update(item.id, { state: "skipped", reason });
    void this.d.bus.emit("send.skipped", { outboxId: item.id, reason });
  }

  private async flagLate(now: Date): Promise<void> {
    for (const item of this.d.outbox.queued()) {
      if (item.deadline && item.deadline.getTime() < now.getTime() && !item.lateEmitted) {
        this.d.outbox.update(item.id, { lateEmitted: true });
        await this.d.bus.emit("send.late", { outboxId: item.id, reason: item.reason ?? PAST_DEADLINE });
      }
    }
  }

  /** Writes that must not be lost run again a few times; false means they still failed. */
  private async persist(write: () => void): Promise<boolean> {
    for (let i = 0; i < WRITE_TRIES; i++) {
      try {
        write();
        return true;
      } catch (err) {
        this.d.logger?.warn({ err: err instanceof Error ? err.message : String(err) }, "writing a send result failed");
        if (i < WRITE_TRIES - 1) await this.d.clock.sleep(WRITE_WAIT_MS);
      }
    }
    return false;
  }

  private async flushUnrecorded(): Promise<void> {
    for (const [id, ref] of [...this.unrecorded]) {
      if (await this.persist(() => this.d.outbox.markSent(id, ref, this.d.clock.now()))) this.unrecorded.delete(id);
    }
  }

  /** True when the channel can send. A disconnect is remembered, so stale items can be dropped when it is back. */
  private connected(): boolean {
    if (this.d.channel.status().connected) return true;
    this.offlineSince ??= this.d.clock.now();
    return false;
  }

  /** Whether an item that became due during the outage is too late to send now (see STALE_REPLY_MS). */
  private stale(item: OutboxItem, dueAt: Date, now: Date): boolean {
    if (item.deadline) return now.getTime() - item.deadline.getTime() > STALE_REPLY_MS;
    if (item.priority <= 1) return now.getTime() - dueAt.getTime() > STALE_REPLY_MS;
    return vnDay(dueAt) !== vnDay(now);
  }

  /** Back after a disconnect: drops what became too late while the channel was down (see STALE_REPLY_MS). Everything else goes the normal way. */
  private dropStale(since: Date, now: Date): void {
    for (const item of this.d.outbox.queued()) {
      if (item.correlationId.startsWith("broadcast:")) continue;
      const dueAt = item.notBefore && item.notBefore.getTime() > item.createdAt.getTime() ? item.notBefore : item.createdAt;
      if (dueAt.getTime() > now.getTime()) continue;
      if (dueAt.getTime() < since.getTime()) {
        const view = this.inspect(item);
        if (!("audience" in view) || view.audience !== "family" || this.stale(item, dueAt, since)) continue;
      }
      if (this.stale(item, dueAt, now)) this.skip(item, STALE_AFTER_DISCONNECT);
    }
  }

  private async once(): Promise<TickResult> {
    const now = this.d.clock.now();
    await this.flushUnrecorded();
    await this.flagLate(now);
    if (!this.connected()) return { sent: false };
    const since = this.d.link?.connected(now, this.offlineSince !== undefined) ?? this.offlineSince;
    if (since) {
      this.dropStale(since, now);
      this.offlineSince = undefined;
    }
    if (this.accountHeld) {
      if (this.probeAt && this.probeAt.getTime() <= now.getTime()) await this.probe(now);
      if (this.accountHeld) return this.probeAt ? { sent: false, nextAt: this.probeAt } : { sent: false };
    }
    if (this.pausedUntil && this.pausedUntil.getTime() > now.getTime()) return { sent: false, nextAt: this.pausedUntil };

    let nextAt: Date | undefined;
    const wakeAt = (at: Date): void => {
      if (!nextAt || at.getTime() < nextAt.getTime()) nextAt = at;
    };
    let chosen: OutboxItem | undefined;

    for (const item of this.d.outbox.queued()) {
      const view = this.inspect(item);
      if ("skip" in view) {
        this.skip(item, view.skip);
        continue;
      }
      if (this.expired(item, view.audience, now)) {
        this.skip(item, PAST_DEADLINE);
        continue;
      }
      const earlier = this.d.outbox.earlierParts(item);
      if (earlier === "broken") {
        this.skip(item, "an earlier part was not sent");
        continue;
      }
      if (earlier === "pending") continue;
      if (this.heldForClock(item, view.audience) || this.heldForStop(item, view.audience)) continue;
      const dueAt = [item.notBefore, item.nextAttemptAt].filter((x): x is Date => x !== undefined).sort((a, b) => b.getTime() - a.getTime())[0];
      if (dueAt && dueAt.getTime() > now.getTime()) {
        wakeAt(dueAt);
        continue;
      }
      const verdict = this.d.limiter.canSend(item.threadId, view.audience, now, item.purpose, item.priority);
      if (!verdict.ok) {
        if (item.reason !== verdict.reason) this.d.outbox.update(item.id, { reason: verdict.reason });
        wakeAt(verdict.retryAt);
        continue;
      }
      chosen = item;
      break;
    }
    if (!chosen) return nextAt ? { sent: false, nextAt } : { sent: false };
    return this.send(chosen.id);
  }

  /**
   * One message to the pinned control group while the account is held. Through: the hold is lifted and Tri is told
   * (info). Refused, or no control group: still held, the next probe waits twice as long, and no new critical alert.
   */
  private async probe(now: Date): Promise<void> {
    const control = this.d.pinned?.().controlGroupId;
    const wait = this.probeWaitMs;
    this.probeWaitMs = Math.min(wait * 2, ACCOUNT_PROBE_MAX_MS);
    this.probeAt = new Date(now.getTime() + this.probeWaitMs);
    if (control === undefined) return;
    try {
      const ref = await this.d.channel.send({ threadId: control, threadKind: "group", text: PROBE_TEXT });
      // Recorded as the account's automated send, so its echo never reads as the person behind the account typing.
      await this.persist(() => this.d.archive.recordSent({ threadId: control, threadKind: "group", text: PROBE_TEXT, attachmentCount: 0, sentRef: ref, outboxId: "account-probe" }, { storeText: true }));
    } catch (err) {
      this.d.logger?.warn({ err: err instanceof Error ? err.name : "error" }, "the probe to the control group failed; sends stay held");
      return;
    } finally {
      if (!(await this.persist(() => this.d.limiter.recordSend(control, this.d.clock.now())))) {
        this.d.logger?.warn({}, "could not record the probe in the limiter log");
      }
    }
    this.releaseHold();
    await this.d.bus.emit("alert.raised", {
      level: "info",
      key: "zalo.account-resumed",
      titleVi: "Zalo nhận tin trở lại; bot gửi tin như thường",
      detailVi: "Bot đã gửi được một tin thử vào nhóm điều khiển, nên đã thôi giữ tin. Tin đang chờ được gửi tiếp.",
      titleEn: "Zalo accepts messages again; the bot sends as usual",
      detailEn: "The bot sent a test message to the control group, so it stopped holding messages. The waiting messages go out now.",
    });
  }

  /** Waits the random pause, checks again, then sends. */
  private async send(id: string): Promise<TickResult> {
    const s = this.settings();
    const first = this.d.outbox.get(id);
    const seen = first ? this.inspect(first) : undefined;
    const conversing = first !== undefined && seen !== undefined && "audience" in seen && isConversation(seen.audience, first.purpose, first.priority);
    const randomMs = (s.jitterMinSeconds + this.d.random() * Math.max(0, s.jitterMaxSeconds - s.jitterMinSeconds)) * 1000;
    const jitterMs = conversing ? Math.min(REPLY_GAP_MS, randomMs) : randomMs;
    await Promise.race([this.d.clock.sleep(jitterMs), this.stopped]);
    if (this.stopping) return { sent: false };
    if (!this.connected()) return { sent: false };

    const now = this.d.clock.now();
    const item = this.d.outbox.get(id);
    if (!item || item.state !== "queued") return { sent: false, nextAt: now };
    const view = this.inspect(item);
    if ("skip" in view) {
      this.skip(item, view.skip);
      return { sent: false, nextAt: now };
    }
    if (this.expired(item, view.audience, now)) return { sent: false, nextAt: now }; // the next look tells its feature, then drops it
    if (this.heldForClock(item, view.audience) || this.heldForStop(item, view.audience)) return { sent: false };
    const verdict = this.d.limiter.canSend(item.threadId, view.audience, now, item.purpose, item.priority);
    if (!verdict.ok) {
      this.d.outbox.update(item.id, { reason: verdict.reason });
      return { sent: false, nextAt: verdict.retryAt };
    }

    this.d.outbox.update(item.id, { state: "sending", reason: null });
    let sentRef: SentRef | undefined;
    try {
      if (item.purpose === "reaction" && item.reaction) await this.d.channel.react(item.reaction.ref, item.reaction.emoji);
      else sentRef = await this.d.channel.send(item.message);
    } catch (err) {
      await this.failed(item, err);
      return { sent: false, nextAt: this.pausedUntil ?? now };
    }

    if (sentRef?.msgId === NOT_PINNED) {
      // The group does not let him pin, and its people have the words already: nothing is tried again, and it says nothing about the account.
      await this.persist(() => this.d.limiter.recordSend(item.threadId, this.d.clock.now(), item.purpose));
      await this.persist(() => this.skip(item, UNPINNED));
      return { sent: true };
    }
    this.failureStreak = 0;
    this.refusals = [];
    if (sentRef?.msgId === SHOWN_TO_NOBODY) await this.unseen(item);
    else await this.afterSend(item, view.audience, sentRef);
    return { sent: true };
  }

  /** Zalo took the message and showed it to nobody: not sent, so nothing that follows a sent message happens. Who can open the group to him is told the first time. */
  private async unseen(item: OutboxItem): Promise<void> {
    const known = this.d.outbox.lastUnseen(item.threadId);
    await this.persist(() => this.d.limiter.recordSend(item.threadId, this.d.clock.now(), item.purpose));
    await this.persist(() => this.skip(item, UNSEEN));
    if (known) return;
    const name = this.d.directory.group(item.threadId)?.name ?? item.threadId;
    await this.d.bus.emit("alert.raised", {
      level: "critical",
      key: `send-unseen:${item.threadId}`,
      titleVi: `Tin Vinh gửi vào nhóm “${name}” không hiện lên`,
      detailVi: "Zalo nhận tin mà không hiện cho ai, thường là vì nhóm chỉ cho trưởng nhóm và phó nhóm gửi tin. Nhờ trưởng nhóm đặt tài khoản Linglot làm phó nhóm.",
      titleEn: `What Vinh sends into the group “${name}” does not show up`,
      detailEn: "Zalo takes the message and shows it to nobody, usually because only the group's head and deputies may write there. Please ask the group's head to make the Linglot account a deputy.",
    });
  }

  /** The channel accepted the message. From here on the row must never go back to the queue. */
  private async afterSend(item: OutboxItem, audience: Audience, sentRef: SentRef | undefined): Promise<void> {
    if (!(await this.persist(() => this.d.outbox.markSent(item.id, sentRef, this.d.clock.now())))) {
      this.unrecorded.set(item.id, sentRef);
      try {
        this.d.outbox.update(item.id, { state: "sent_unrecorded", reason: "sent, result not written" });
      } catch {
        // The row stays "sending"; a restart marks it uncertain, never queued.
      }
      await this.d.bus.emit("alert.raised", {
        level: "critical",
        key: "send-unrecorded",
        titleVi: "Đã gửi tin nhưng không ghi được kết quả",
        detailVi: `Tin nhắn tới ${item.threadId} đã gửi đi nhưng cơ sở dữ liệu không ghi được. Bot sẽ thử ghi lại và không gửi lại tin này.`,
        titleEn: "A message was sent but its result could not be recorded",
        detailEn: `The message to ${item.threadId} went out but the database could not record it. The bot will try to record it again and will not resend it.`,
      });
    }
    const at = this.d.clock.now();
    if (!(await this.persist(() => this.d.limiter.recordSend(item.threadId, at, item.purpose)))) {
      this.d.logger?.warn({ outboxId: item.id }, "could not record a send in the limiter log");
    }
    if (item.purpose !== "reaction" && sentRef) this.archive(item, audience, sentRef);
    await this.d.bus.emit("send.done", { outboxId: item.id, sentRef: sentRef ?? { msgId: item.reaction?.ref.msgId ?? "", at } });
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
      // Each picture of one send is its own message on Zalo: without these rows their echoes look like a person typing.
      for (const msgId of sentRef.also ?? []) {
        this.d.archive.recordSent({ threadId: item.threadId, threadKind: item.threadKind, attachmentCount: 1, sentRef: { msgId, at: sentRef.at }, outboxId: item.id }, { storeText: false });
      }
    } catch (err) {
      // The message is already out; never retry because the archive failed.
      this.d.logger?.warn({ outboxId: item.id, err: err instanceof Error ? err.message : String(err) }, "could not archive a sent message");
    }
  }

  private async failed(item: OutboxItem, err: unknown): Promise<void> {
    const now = this.d.clock.now();
    // Nothing left and the channel is down: the message waits for the reconnect, using no attempt, no slot and no alert.
    // A send that may have gone out (maybeSent) is never put back: losing a message beats sending it twice.
    if (err instanceof ChannelSendError && !err.maybeSent && !this.connected()) {
      if (!(await this.persist(() => this.d.outbox.update(item.id, { state: "queued", reason: CHANNEL_DISCONNECTED })))) {
        this.d.logger?.warn({ outboxId: item.id }, "could not put a send back in the queue after a disconnect");
      }
      return;
    }
    const attempts = item.attempts + 1;
    const s = this.settings();
    const detail = err instanceof Error ? err.name : "error";
    this.d.logger?.warn({ outboxId: item.id, threadId: item.threadId, attempts, err: detail }, "send failed");
    // A failed attempt still used a slot: it counts in the per-minute and per-thread windows.
    if (!(await this.persist(() => this.d.limiter.recordSend(item.threadId, now, item.purpose)))) {
      this.d.logger?.warn({ outboxId: item.id }, "could not record a failed attempt in the limiter log");
    }

    const safeToRetry = err instanceof ChannelSendError && !err.maybeSent;
    const delay = safeToRetry ? s.retryMinutes[attempts - 1] : undefined;
    // If these writes keep failing the row stays "sending"; a restart marks it uncertain. The streak below still advances.
    if (delay !== undefined) {
      const retryAt = new Date(now.getTime() + delay * 60_000);
      if (!(await this.persist(() => this.d.outbox.update(item.id, { state: "queued", attempts, reason: "send failed, will retry", nextAttemptAt: retryAt })))) {
        this.d.logger?.warn({ outboxId: item.id }, "could not queue a failed send for retry");
      }
    } else {
      const reason = safeToRetry ? "send failed" : "uncertain delivery";
      if (!(await this.persist(() => this.d.outbox.update(item.id, { state: "failed", attempts, reason })))) {
        this.d.logger?.warn({ outboxId: item.id }, "could not mark a send as failed");
      }
      await this.d.bus.emit("alert.raised", {
        level: "warn",
        key: `send-failed:${item.threadId}`,
        titleVi: "Không gửi được tin nhắn",
        detailVi: safeToRetry
          ? `Tin nhắn tới cuộc trò chuyện ${item.threadId} (chức năng ${item.feature}) không gửi được sau ${attempts} lần thử.`
          : `Không rõ tin nhắn tới ${item.threadId} (chức năng ${item.feature}) đã gửi hay chưa, nên bot không gửi lại. Hãy kiểm tra trong nhóm.`,
        titleEn: "A message could not be sent",
        detailEn: safeToRetry
          ? `The message to conversation ${item.threadId} (feature ${item.feature}) could not be sent after ${attempts} tries.`
          : `It is unknown whether the message to ${item.threadId} (feature ${item.feature}) went out, so the bot does not resend it. Please check in the group.`,
      });
    }

    // Zalo saying "no" in several different chats in a row is a refusal of the account (anti-spam, restriction):
    // retrying makes it worse, so every send is held, never retried, and Tri is told once. A probe to the control group
    // after 30 minutes (then with backoff), "tiếp tục gửi" after its approval, or a restart lifts it.
    this.refusals = err instanceof ChannelSendError && err.refused ? [...this.refusals, item.threadId] : [];
    if (!this.accountHeld && new Set(this.refusals).size >= REFUSAL_CHATS_BEFORE_HOLD) {
      this.accountHeld = true;
      this.probeWaitMs = ACCOUNT_PROBE_FIRST_MS;
      this.probeAt = new Date(now.getTime() + ACCOUNT_PROBE_FIRST_MS);
      this.d.logger?.warn({ refusals: this.refusals.length }, "the service refuses the account; every send is held");
      await this.d.bus.emit("alert.raised", {
        level: "critical",
        key: "zalo.account-refused",
        titleVi: "Zalo đang chặn gửi tin từ tài khoản Linglot",
        detailVi: `${ACCOUNT_HOLD_VI} Tin đang chờ vẫn nằm trong hàng đợi. Đừng gửi tay hàng loạt từ tài khoản này; báo Tri. Muốn gửi lại ngay: gõ “tiếp tục gửi” trong nhóm điều khiển rồi duyệt mã #A hiện trên trang Trạng thái của Bảng điều khiển.`,
        titleEn: "Zalo is blocking sends from the Linglot account",
        detailEn: `${ACCOUNT_HOLD_EN} Waiting messages stay in the queue. Do not send to many groups by hand from this account; tell Tri. To send again at once: type “resume sending” in the control group, then approve the #A code shown on the dashboard's Status page.`,
      });
    }

    this.failureStreak++;
    if (this.failureStreak >= FAILURES_BEFORE_PAUSE) {
      this.failureStreak = 0;
      this.pausedUntil = new Date(now.getTime() + s.failurePauseSeconds * 1000);
      await this.d.bus.emit("alert.raised", {
        level: "warn",
        key: "send-failures",
        titleVi: "Gửi tin liên tiếp bị lỗi",
        detailVi: `Ba lần gửi liên tiếp không thành công. Bot tạm dừng gửi ${Math.round(s.failurePauseSeconds)} giây rồi thử lại.`,
        titleEn: "Several sends in a row failed",
        detailEn: `Three sends in a row failed. The bot pauses sending for ${Math.round(s.failurePauseSeconds)} seconds, then tries again.`,
      });
    }
  }
}
