/** zca-js close codes for "another session took over this account". */
export const TAKEOVER_CODES: readonly number[] = [3000, 3003];

export const TAKEOVER_WINDOW_MS = 10 * 60_000;

/** `ChannelStatus.reason` of a channel that stopped because another session took the account over. The bot raises a critical alert on it. */
export const TAKEOVER_REASON = "another session";

/**
 * Decides what to do when the Zalo socket drops. One takeover code is normal (zca-js retries and
 * usually wins the account back); a second one within 10 minutes means a person is signed in
 * somewhere else, so fighting for the account would only get it flagged. Ordinary drops always retry.
 * In the core so the Zalo channel and the fake channel of the tests follow the same rule.
 */
export class TakeoverGuard {
  private lastTakeoverAt: number | undefined;
  private stopped = false;

  onClose(code: number, at: Date): "retry" | "stop" {
    if (this.stopped) return "stop";
    if (!TAKEOVER_CODES.includes(code)) return "retry";
    const now = at.getTime();
    if (this.lastTakeoverAt !== undefined && now - this.lastTakeoverAt <= TAKEOVER_WINDOW_MS) {
      this.stopped = true;
      return "stop";
    }
    this.lastTakeoverAt = now;
    return "retry";
  }
}
