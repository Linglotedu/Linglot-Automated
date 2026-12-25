import type { IncomingEvent } from "../channel/channel.js";
import { foldVi } from "../time/normalize-vi.js";
import type { Line } from "./memory.js";

/**
 * Whom a message in a group is for, read from what people do on Zalo, not from what it says:
 * - "me": it tags him, quotes him or says his name;
 * - "others": it tags or quotes somebody else; or it answers the person who just tagged or quoted its writer; or it goes on
 *   in a talk two people are having;
 * - "open": said to the room.
 * What is for others he leaves alone, whatever it is about.
 */
type Addressee = "me" | "others" | "open";

/** A talk between two people goes on this long after its last line. */
const TALK_MS = 10 * 60_000;
/** A tag waits this long for the tagged person's answer. */
const ANSWER_MS = 24 * 3_600_000;

/** A tag typed by hand ("@Thu Hà"), which Zalo does not report as one: still said to them. His own name would have called him. */
const typedTag = (e: IncomingEvent): boolean => /^\s*@\p{L}/u.test(e.text ?? "");
/** It tags or quotes somebody. */
export const atSomebody = (e: IncomingEvent): boolean => e.mentions.length > 0 || e.quote !== undefined || typedTag(e);

type Talk = { between: Set<string>; at: number };

export class Addressees {
  private readonly talks = new Map<string, Talk>();
  /** Who was tagged or quoted by the last message to somebody, per thread: their next line answers it. */
  private readonly awaited = new Map<string, { by: string; who: Set<string>; at: number }>();

  /** `lines`: the thread before this message, oldest first; it covers what was said before a restart. */
  of(e: IncomingEvent, me: { id: string; called: boolean }, lines: readonly Line[]): Addressee {
    const now = e.at.getTime();
    const key = e.threadId;
    if (me.called) {
      this.talks.delete(key);
      this.awaited.delete(key);
      return "me";
    }
    const to = new Set([...e.mentions, ...(e.quote ? [e.quote.senderId] : [])].filter((id) => id !== "" && id !== me.id && id !== e.senderId));
    if (to.size > 0) {
      this.awaited.set(key, { by: e.senderId, who: to, at: now });
      this.talks.set(key, { between: new Set([e.senderId, ...to]), at: now });
      return "others";
    }
    if (typedTag(e)) return "others";
    const waits = this.awaited.get(key);
    if (waits !== undefined && now - waits.at <= ANSWER_MS && (waits.who.has(e.senderId) || waits.who.has("all"))) {
      this.awaited.delete(key);
      this.talks.set(key, { between: new Set([e.senderId, waits.by]), at: now });
      return "others";
    }
    const talk = this.talks.get(key);
    if (talk !== undefined && talk.between.has(e.senderId) && now - talk.at <= TALK_MS) {
      talk.at = now;
      return "others";
    }
    // After a restart only the text is left: "@Thai Huu Tri …" by the last person who wrote, answered by Thai Huu Tri.
    const last = lines.findLast((l) => !l.mine);
    if (waits === undefined && last !== undefined && last.senderId !== e.senderId && now - last.at.getTime() <= ANSWER_MS && tags(last.text, e.senderName)) {
      this.talks.set(key, { between: new Set([e.senderId, ...(last.senderId !== undefined ? [last.senderId] : [])]), at: now });
      return "others";
    }
    return "open";
  }
}

const tags = (text: string, name: string): boolean => name.trim() !== "" && foldVi(text).includes(`@${foldVi(name.trim())}`);
