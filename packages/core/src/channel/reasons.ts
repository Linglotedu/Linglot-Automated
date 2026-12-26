import { TAKEOVER_REASON } from "./takeover.js";

/**
 * Every `ChannelStatus.reason` a channel of this platform sets. They are English codes for the log; people see them
 * only through the admin page's catalogue (packages/admin `channelReason`), never raw.
 */
export const CHANNEL_REASONS = {
  waitingQr: "waiting for QR sign-in",
  qrFailed: "QR sign-in failed",
  qrExpired: "QR code expired too many times",
  devProduction: "dev clone must not sign in to production",
  connecting: "connecting",
  reconnecting: "reconnecting",
  takeover: TAKEOVER_REASON,
  /** A login made no progress for 10 minutes: the bot raises one alert, and the program that holds the connection restarts itself (a hung request). */
  loginStuck: "sign-in stuck",
  /** No answer from Zalo at all (no network): the channel waits and retries the saved session every 20 minutes. */
  offline: "waiting for the network",
  /** Reconnecting failed again and again: the channel stopped trying until someone signs in again. */
  needsSignIn: "gave up reconnecting",
  /** Too many fresh sign-ins lately: the channel waits until `ChannelStatus.retryAt` before the next QR. */
  signInWait: "waiting before the next sign-in",
  /** The fake channel adds the close code: `disconnected (1006)`. */
  disconnected: "disconnected",
} as const;

export type ChannelReason = (typeof CHANNEL_REASONS)[keyof typeof CHANNEL_REASONS];
