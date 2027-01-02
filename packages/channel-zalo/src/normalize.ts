import { foldVi, type AttachmentRef, type GroupEventType, type IncomingEvent, type MessageRef, type ThreadKind } from "@linglot/core";
import { iconToEmoji } from "./reactions.js";

export type NormalizeOptions = {
  /** Names the bot answers to. "@<name>" in the text counts as a mention even when Zalo sent no structured one. */
  selfNames?: readonly string[];
};

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : typeof v === "number" ? String(v) : undefined);

const ATTACHMENT_KIND: Record<string, AttachmentRef["kind"]> = {
  "chat.photo": "photo",
  "share.file": "file",
  "chat.recommended": "link",
  "chat.link": "link",
  "chat.video.msg": "video",
  "chat.voice": "voice",
};

/**
 * What people send by hand that has neither words nor one of the files above. Any other such line of the account's own (about a note it pinned, a reminder, a poll)
 * is Zalo's: nobody sits at the account because of it, so it is no message.
 */
const BY_HAND = new Set(["chat.sticker", "chat.gif", "chat.doodle", "chat.location.new"]);

function toDate(ts: unknown): Date {
  const n = Number(ts);
  return Number.isFinite(n) && n > 0 ? new Date(n) : new Date(0);
}

/** The words typed with a photo: Zalo gives them as its title. A file's title is its name. */
const captionOf = (content: unknown): string | undefined => (isRec(content) ? (str(content.title) ?? str(content.description)) : undefined);

function attachmentOf(msgId: string, msgType: string, content: unknown): AttachmentRef[] {
  const kind = ATTACHMENT_KIND[msgType];
  if (kind === undefined || !isRec(content)) return [];
  const url = str(content.href);
  const name = kind === "photo" ? undefined : str(content.title);
  let size: number | undefined;
  if (typeof content.params === "string") {
    try {
      const params: unknown = JSON.parse(content.params);
      const n = isRec(params) ? Number(params.fileSize) : NaN;
      if (Number.isFinite(n) && n > 0) size = n;
    } catch {
      // params is free-form; a file without a readable size is still a file
    }
  }
  return [{ kind, refId: msgId, ...(url ? { url } : {}), ...(name ? { name } : {}), ...(kind === "file" && size !== undefined ? { size } : {}) }];
}

/**
 * A message with a link in it comes from Zalo as a card: what was typed is its title, the address stands apart. For
 * everybody who reads it here it is what the person sent: words and a link. A shared contact is no such text.
 */
function linkText(content: unknown): string | undefined {
  if (!isRec(content) || /user/iu.test(str(content.action) ?? "")) return undefined;
  const href = str(content.href) ?? "";
  const title = str(content.title) ?? "";
  if (!/^https?:/iu.test(href)) return title === "" ? undefined : title;
  return title === "" || title.includes(href) ? title || href : `${title} ${href}`;
}

/** Zalo's number for a quoted message with a link. */
const QUOTED_LINK = 38;

/** Zalo's own numbers for the kinds of a quoted message that can be looked at. */
const QUOTED_KIND: Record<number, AttachmentRef["kind"]> = { 32: "photo", 46: "file" };

/**
 * The quoted message as Zalo repeats it: who, when, its text, and its photo or file. The quote is the
 * sender's claim, so the file is kept apart from what other threads sent: never found by a message id alone.
 */
function quoteOf(q: Rec, threadId: string): IncomingEvent["quote"] {
  const msgId = str(q.globalMsgId);
  if (msgId === undefined) return undefined;
  const name = str(q.fromD);
  const ts = Number(q.ts);
  const kind = QUOTED_KIND[Number(q.cliMsgType)];
  const isLink = Number(q.cliMsgType) === QUOTED_LINK;
  let said = typeof q.msg === "string" ? q.msg : "";
  let attachments: AttachmentRef[] = [];
  if (kind !== undefined || isLink) {
    let a: unknown = q.attach;
    if (typeof a === "string") {
      try {
        a = JSON.parse(a);
      } catch {
        a = undefined; // free-form: the photo is then only known when we saw the original
      }
    }
    if (isLink) {
      const card = linkText(a) ?? "";
      said = said === "" || card.includes(said) ? card || said : `${said} ${card}`;
    }
    const url = isRec(a) ? (str(a.href) ?? str(a.oriUrl) ?? str(a.normalUrl)) : undefined;
    if (kind === "photo" && said === "") said = captionOf(a) ?? "";
    const title = isRec(a) && kind === "file" ? str(a.title) : undefined;
    if (kind !== undefined) attachments = [{ kind, refId: `quote:${threadId}:${msgId}`, ...(url ? { url } : {}), ...(title ? { name: title } : {}) }];
  }
  return {
    msgId, ...(str(q.cliMsgId) !== undefined ? { cliMsgId: str(q.cliMsgId) as string } : {}), senderId: str(q.ownerId) ?? "", ...(name ? { senderName: name } : {}),
    ...(said !== "" ? { text: said } : {}),
    ...(Number.isFinite(ts) && ts > 0 ? { at: new Date(ts) } : {}), ...(attachments.length > 0 ? { attachments } : {}),
  };
}

function mentionsOf(raw: unknown, text: string | undefined, ownId: string, selfNames: readonly string[]): string[] {
  const out: string[] = [];
  if (Array.isArray(raw)) {
    for (const m of raw) {
      if (!isRec(m)) continue;
      const id = m.type === 1 ? "all" : str(m.uid);
      if (id !== undefined && !out.includes(id)) out.push(id);
    }
  }
  if (text !== undefined && !out.includes(ownId)) {
    const folded = foldVi(text);
    if (selfNames.some((n) => foldVi(n).length > 0 && folded.includes(`@${foldVi(n)}`))) out.push(ownId);
  }
  return out;
}

function normalizeMessage(msg: Rec, data: Rec, ownId: string, opts: NormalizeOptions): IncomingEvent | null {
  const msgId = str(data.msgId);
  const threadId = str(msg.threadId);
  const msgType = str(data.msgType);
  if (msgId === undefined || threadId === undefined || msgType === undefined) return null;
  if (msg.type !== 0 && msg.type !== 1) return null;
  if (typeof data.content !== "string" && !isRec(data.content)) return null;
  const threadKind: ThreadKind = msg.type === 1 ? "group" : "user";
  const fromSelf = msg.isSelf === true || str(data.uidFrom) === ownId;
  const kind = ATTACHMENT_KIND[msgType];
  const text = typeof data.content === "string" ? data.content : kind === "link" ? linkText(data.content) : kind === "photo" ? captionOf(data.content) : undefined;
  if (fromSelf && text === undefined && kind === undefined && !BY_HAND.has(msgType)) return null;
  const quote = isRec(data.quote) ? quoteOf(data.quote, threadId) : undefined;
  return {
    kind: "message",
    msgId,
    ref: { msgId, cliMsgId: str(data.cliMsgId) ?? "", threadId, threadKind },
    threadId,
    threadKind,
    senderId: fromSelf ? ownId : (str(data.uidFrom) ?? ""),
    senderName: str(data.dName) ?? "",
    ...(text !== undefined ? { text } : {}),
    mentions: mentionsOf(data.mentions, text, ownId, opts.selfNames ?? []),
    ...(quote ? { quote } : {}),
    attachments: attachmentOf(msgId, msgType, data.content),
    ...(fromSelf ? { fromSelf: true } : {}),
    at: toDate(data.ts),
  };
}

function normalizeReaction(r: Rec, data: Rec, ownId: string): IncomingEvent | null {
  const content = data.content;
  if (!isRec(content) || !Array.isArray(content.rMsg)) return null;
  const target = content.rMsg.find(isRec);
  const targetMsgId = target ? str(target.gMsgID) : undefined;
  const msgId = str(data.msgId);
  const threadId = str(r.threadId);
  if (targetMsgId === undefined || msgId === undefined || threadId === undefined) return null;
  const threadKind: ThreadKind = r.isGroup === true ? "group" : "user";
  const fromSelf = r.isSelf === true || str(data.uidFrom) === ownId;
  return {
    kind: "reaction",
    msgId,
    ref: { msgId, cliMsgId: str(data.cliMsgId) ?? "", threadId, threadKind },
    threadId,
    threadKind,
    senderId: fromSelf ? ownId : (str(data.uidFrom) ?? ""),
    senderName: str(data.dName) ?? "",
    mentions: [],
    attachments: [],
    reaction: { emoji: iconToEmoji(typeof content.rIcon === "string" ? content.rIcon : ""), targetMsgId },
    ...(fromSelf ? { fromSelf: true } : {}),
    at: toDate(data.ts),
  };
}

function groupEventType(act: string, ids: string[], ownId: string): GroupEventType | undefined {
  switch (act) {
    case "update":
      return "renamed";
    case "join":
      // He himself was added: for him the group begins now.
      return ids.includes(ownId) ? "created" : "member_joined";
    case "leave":
      return ids.includes(ownId) ? "self_removed" : "member_left";
    case "remove_member":
    case "block_member":
      return ids.includes(ownId) ? "self_removed" : "member_left";
    default:
      return undefined;
  }
}

function normalizeGroupEvent(e: Rec, data: Rec, ownId: string): IncomingEvent | null {
  const act = str(e.act);
  const threadId = str(e.threadId);
  if (act === undefined || threadId === undefined) return null;
  const members = Array.isArray(data.updateMembers) ? data.updateMembers.filter(isRec).map((m) => str(m.id)).filter((id): id is string => id !== undefined) : [];
  const type = groupEventType(act, members, ownId);
  if (type === undefined) return null;
  const name = str(data.groupName);
  const time = str(data.time) ?? "0";
  const msgId = `ge:${act}:${threadId}:${time}:${members.join(",")}`;
  const ref: MessageRef = { msgId, cliMsgId: msgId, threadId, threadKind: "group" };
  const senderId = str(data.sourceId) ?? "";
  // zca-js sets isSelf whenever the bot is among the members, which is exactly the bot-added/removed case the core must see.
  const fromSelf = senderId === ownId;
  return {
    kind: "group",
    msgId,
    ref,
    threadId,
    threadKind: "group",
    senderId,
    senderName: "",
    mentions: [],
    attachments: [],
    groupEvent: { type, ...(name ? { name } : {}), ...(type === "renamed" ? {} : { memberIds: members }) },
    ...(fromSelf ? { fromSelf: true } : {}),
    at: toDate(time),
  };
}

/**
 * Turns one zca-js listener payload (a message, a reaction or a group event) into an IncomingEvent.
 * Text is passed through untouched: Vietnamese normalization (NFC, folding) belongs to the matchers.
 * The account's own messages are returned with `fromSelf: true`, not dropped. Unknown shapes give null.
 */
export function normalizeZca(raw: unknown, ownId: string, opts: NormalizeOptions = {}): IncomingEvent | null {
  if (!isRec(raw)) return null;
  const data = raw.data;
  if (typeof raw.act === "string" && typeof raw.type === "string") return isRec(data) ? normalizeGroupEvent(raw, data, ownId) : null;
  if (!isRec(data)) return null;
  if (isRec(data.content) && "rIcon" in data.content) return normalizeReaction(raw, data, ownId);
  return normalizeMessage(raw, data, ownId, opts);
}
