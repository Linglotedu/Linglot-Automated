import type { IncomingEvent } from "../channel/channel.js";
import type { GroupRecord } from "../directory/directory.js";
import { foldVi } from "../time/normalize-vi.js";

type Relevance = "addressed" | "observe" | "ignore";
export type Me = { id: string; names: string[] };
export type Pinned = { controlGroupId?: string; testGroupId?: string };

/** What kind of thread an event arrived in, as far as the bot's behaviour goes. The pinned ids decide `control` and `test`. */
export type ThreadClass = "dm" | "control" | "test" | "staff" | "teachers" | "main" | "private" | "one_to_one" | "unknown";

export function threadClassOf(e: IncomingEvent, group: GroupRecord | null | undefined, pinned: Pinned): ThreadClass {
  if (e.threadKind === "user") return "dm";
  if (e.threadId === pinned.controlGroupId) return "control";
  if (e.threadId === pinned.testGroupId) return "test";
  if (!group) return "unknown";
  // A group the name rules merely proposed as control or test is not one: only the pinned ids count.
  if (group.kind === "control" || group.kind === "test") return "unknown";
  // A group whose name only looks like a teacher group may have families in it: until a person confirms it, it is unknown.
  if (group.kind === "teachers" && !group.confirmed) return "unknown";
  return group.kind;
}

/** The name the message starts with ("linglot"), if any. A name inside a longer word ("linglots") does not count. */
export function leadingName(text: string | undefined, names: string[]): string | undefined {
  if (!text) return undefined;
  const folded = foldVi(text).replace(/^@/u, "");
  for (const name of names.map((n) => foldVi(n)).filter((n) => n !== "")) {
    if (folded.startsWith(name) && !/[\p{L}\p{N}]/u.test(folded.charAt(name.length))) return name;
  }
  return undefined;
}

/** Text without a leading "@linglot" / "linglot,". */
export function stripLeadingName(text: string, names: string[]): string {
  const name = leadingName(text, names);
  if (!name) return text;
  const t = text.normalize("NFC").trim().replace(/^@/u, "");
  return t.slice(name.length).replace(/^[\s,:;.!-]+/u, "");
}

/**
 * Whether the bot should act on an event.
 * - addressed: a DM from staff, or an explicit address (mention, name prefix, quote of the bot) in a control, test, staff or teacher group.
 * - observe: everything else that is a real event (archived, seen by observers, never answered).
 * - ignore: the bot's own messages.
 * An ordinary message in the control or test group is `observe` here; the pipeline may still let him read it.
 */
export function relevance(
  e: IncomingEvent,
  me: Me,
  group: GroupRecord | null | undefined,
  pinned: Pinned,
  opts: { senderIsStaff?: boolean } = {},
): Relevance {
  if (e.fromSelf) return "ignore";
  if (e.kind !== "message") return "observe";
  const cls = threadClassOf(e, group, pinned);
  if (cls === "dm") return opts.senderIsStaff ? "addressed" : "observe";
  const explicit = e.mentions.includes(me.id) || e.quote?.senderId === me.id || leadingName(e.text, me.names) !== undefined;
  return explicit && (cls === "control" || cls === "test" || cls === "staff" || cls === "teachers") ? "addressed" : "observe";
}
