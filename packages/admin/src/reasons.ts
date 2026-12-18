import { CHANNEL_REASONS } from "@linglot/core";
import type { T } from "./i18n.js";
import { formatVn } from "./layout.js";
import { CHANNEL_FALLBACK, CHANNEL_REASON, signInWaitUntil } from "./strings.js";

/**
 * Words for a channel's status reason (an English code, kept for the log). Every page that shows why Zalo is not
 * connected goes through here; a reason the catalogue does not know is never shown as it is: it gets the general sentence.
 */
export function channelReason(reason: string | undefined, retryAt?: Date): T {
  if (reason === undefined || reason === "") return CHANNEL_FALLBACK;
  if (reason === CHANNEL_REASONS.signInWait && retryAt) return signInWaitUntil(formatVn(retryAt, "vi").slice(0, 5));
  const known = (CHANNEL_REASON as Record<string, T>)[reason];
  if (known !== undefined) return known;
  // `disconnected (1006)`: the code is for the log.
  if (reason.startsWith(`${CHANNEL_REASONS.disconnected} (`)) return CHANNEL_REASON[CHANNEL_REASONS.disconnected];
  return CHANNEL_FALLBACK;
}
