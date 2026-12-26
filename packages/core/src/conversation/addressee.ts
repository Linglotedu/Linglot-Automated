import type { IncomingEvent } from "../channel/channel.js";
import { foldVi } from "../time/normalize-vi.js";
import type { Line } from "./memory.js";

/**
 * Whom a message in a group is for, read from what people do on Zalo, not from what it says:
 * - "me": it tags him, quotes him or says his name;
 * - "others": it tags or quotes somebody else, or is what its writer adds right after such a line: he leaves it alone, whatever it
 *   is about;
 * - "talk": it answers the person who just tagged or quoted its writer, or goes on in a talk two people are having: hardly for him;
 * - "open": said to the room, as with "@All".
 */
type Addressee = "me" | "others" | "talk" | "open";

/** A talk between two people goes on this long after its last line. */
const TALK_MS = 10 * 60_000;
/** A tag waits this long for the tagged person's answer. */
const ANSWER_MS = 24 * 3_600_000;
/** What somebody writes this soon after calling a person, with nobody in between, goes on to that person ("@Khoa", then "gửi lên nhé"). */
const GOES_ON_MS = 2 * 60_000;

/** A tag typed by hand ("@Thu Hà"), which Zalo does not report as one: still said to them. His own name would have called him. */
const typedTag = (e: IncomingEvent): boolean => /^\s*@\p{L}/u.test(e.text ?? "");
/** The message tags him, or quotes one of his with nobody else called in it: "@Khoa" under a message of his is an order to Khoa. */
export const tagsHim = (e: IncomingEvent, meId: string): boolean =>
  e.mentions.includes(meId) || (e.quote?.senderId === meId && !typedTag(e) && e.mentions.every((id) => id === "all"));

/** "@All", tagged or typed, and nobody by name: said to the room, so to him as well. */
export const toAll = (e: IncomingEvent): boolean => e.mentions.every((id) => id === "all") && (e.mentions.length > 0 || /(^|\s)@all(?!\p{L})/iu.test(e.text ?? ""));

type Talk = { between: Set<string>; at: number };

export class Addressees {
  private readonly talks = new Map<string, Talk>();
  /** Who was tagged or quoted by the last message to somebody, per thread: their next line answers it. */
  private readonly awaited = new Map<string, { by: string; who: Set<string>; at: number }>();
  /** The newest message that called somebody else, per thread, with what its writer added to it since. */
  private readonly toOthers = new Map<string, string>();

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
    }
    if (toAll(e)) return "open";
    const before = lines.at(-1);
    const goesOn = before !== undefined && before.senderId === e.senderId && before.msgId === this.toOthers.get(key) && now - before.at.getTime() <= GOES_ON_MS;
    if (to.size > 0 || typedTag(e) || goesOn) {
      this.toOthers.set(key, e.msgId);
      return "others";
    }
    const waits = this.awaited.get(key);
    if (waits !== undefined && now - waits.at <= ANSWER_MS && (waits.who.has(e.senderId) || waits.who.has("all"))) {
      this.awaited.delete(key);
      this.talks.set(key, { between: new Set([e.senderId, waits.by]), at: now });
      return "talk";
    }
    const talk = this.talks.get(key);
    if (talk !== undefined && talk.between.has(e.senderId) && now - talk.at <= TALK_MS) {
      talk.at = now;
      return "talk";
    }
    // After a restart only the text is left: "@Thai Huu Tri …" by the last person who wrote, answered by Thai Huu Tri.
    const last = lines.findLast((l) => !l.mine);
    if (waits === undefined && last !== undefined && last.senderId !== e.senderId && now - last.at.getTime() <= ANSWER_MS && tags(last.text, e.senderName)) {
      this.talks.set(key, { between: new Set([e.senderId, ...(last.senderId !== undefined ? [last.senderId] : [])]), at: now });
      return "talk";
    }
    return "open";
  }
}

const tags = (text: string, name: string): boolean => name.trim() !== "" && foldVi(text).includes(`@${foldVi(name.trim())}`);
