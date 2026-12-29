import type { ArchivedMessage } from "../archive/archive.js";
import type { AttachmentRef, IncomingEvent } from "../channel/channel.js";
import { linksIn } from "../media/links.js";

/** How many earlier messages of a thread Vinh reads, and for how long the memory keeps them. */
export const HISTORY_LINES = 20;
const KEEP_LINES_MS = 12 * 3_600_000;
/** A photo the same person sent this recently belongs to what they say now. */
const PHOTO_WINDOW_MS = 10 * 60_000;
/** At most this many photos are looked at in one turn. */
const MAX_PHOTOS = 4;
const KEEP_PHOTOS = 30;
/** Photos sent one after the other with no longer pause than this are one piece of work. */
const BURST_MS = 2 * 60_000;
/** "Chấm bài này nhé" of a colleague is about the last piece somebody showed there, when it is no older than this. */
const LAST_PIECE_MS = 12 * 3_600_000;
/** What else a colleague asks is about it only this long: a picture costs many times what a message does. */
const LAST_SHOWN_MS = 3_600_000;

/** One earlier message as Vinh reads it. `senderId` is undefined for his own. */
export type Line = { at: Date; msgId?: string; senderId?: string; senderName: string; text: string; mine: boolean };
type Photo = { at: number; msgId: string; cliMsgId: string; senderId: string; refs: AttachmentRef[]; words: boolean; answered?: true };

const isPhoto = (a: AttachmentRef): boolean => a.kind === "photo" || (a.kind === "file" && /\.(?:jpe?g|jfif|png|webp|gif|bmp|heic|heif|avif|jxl|tiff?)$/iu.test(a.name ?? ""));
/** What he looks at: photos, and every file, sent or behind a link, whose pages are drawn as pictures (`PackDef.conversation.pages`). What it is, its content says. */
export const photosOf = (e: Pick<IncomingEvent, "attachments" | "text" | "msgId">): AttachmentRef[] => [...e.attachments, ...linksIn(e)].filter((a) => a.kind === "photo" || a.kind === "file");

/** The photo or file of a quoted message that is no longer in memory, as the channel repeats it. */
const quotedPhotos = (e: IncomingEvent): AttachmentRef[] => (e.quote === undefined ? [] : photosOf({ ...e.quote, attachments: e.quote.attachments ?? [] }));

/** A quote is sent with the same moment as the message it quotes, give or take the rounding. */
const SAME_MOMENT_MS = 2_000;

/**
 * Is this the quoted message? By its id, by the sender's own id of it (Zalo's quote of a photo may carry another message id), or by
 * who sent it when.
 */
const isQuoted = (p: Photo, q: IncomingEvent["quote"]): boolean =>
  q !== undefined &&
  (p.msgId === q.msgId || (p.cliMsgId !== "" && p.cliMsgId === q.cliMsgId) || (q.at !== undefined && p.senderId === q.senderId && Math.abs(p.at - q.at.getTime()) <= SAME_MOMENT_MS));

/** What a message carries besides its text, in words ("[2 ảnh]", "[tệp bai-tap.pdf]"). */
export function attachmentNote(e: Pick<IncomingEvent, "attachments">): string {
  const photos = e.attachments.filter(isPhoto).length;
  const others = e.attachments.filter((a) => !isPhoto(a) && a.kind !== "link");
  const names: Record<string, string> = { file: "tệp", video: "video", voice: "tin thoại" };
  return [...(photos > 0 ? [`[${photos} ảnh]`] : []), ...others.map((a) => `[${names[a.kind] ?? "tệp"}${a.name ? ` ${a.name}` : ""}]`)].join(" ");
}

/**
 * The last messages of each thread, in memory only (a restart forgets them): the conversation in threads whose text the
 * archive may not keep, Vinh's replies that are still on their way, and the photos people sent.
 */
export class ThreadMemory {
  private readonly lines = new Map<string, Line[]>();
  private readonly photos = new Map<string, Photo[]>();
  /** The last piece somebody replied to, and when: what they say next is about it too, also when it was sent before a restart. */
  private readonly pointed = new Map<string, Photo>();

  add(threadId: string, line: Line): void {
    const since = line.at.getTime() - KEEP_LINES_MS;
    this.lines.set(threadId, [...(this.lines.get(threadId) ?? []).filter((l) => l.at.getTime() >= since), line].slice(-HISTORY_LINES));
  }

  /** Remembers a message of a person: its text (with what it carries) and its photos. `me`: his own id, for a picture of his is no piece of work. */
  hear(e: IncomingEvent, me?: string): void {
    this.see(e, me);
    const text = [e.text ?? "", attachmentNote(e)].filter((x) => x !== "").join(" ");
    if (text !== "") this.add(e.threadId, { at: e.at, msgId: e.msgId, senderId: e.senderId, senderName: e.senderName, text, mine: false });
  }

  /** Remembers only where the photos and files of a message are, so that a colleague can ask about them. */
  see(e: IncomingEvent, me?: string): void {
    const piece = me === undefined || e.quote === undefined || e.quote.senderId === me ? [] : this.quotedPiece(e);
    if (piece.length > 0) this.pointed.set(e.threadId, { at: e.at.getTime(), msgId: "", cliMsgId: "", senderId: e.senderId, refs: piece, words: true });
    const refs = photosOf(e);
    if (refs.length > 0) {
      this.photos.set(e.threadId, [...(this.photos.get(e.threadId) ?? []), { at: e.at.getTime(), msgId: e.msgId, cliMsgId: e.ref.cliMsgId, senderId: e.senderId, refs, words: (e.text ?? "").trim() !== "" }].slice(-KEEP_PHOTOS));
    }
  }

  /** What one person sent in a row around `p`: the pages of one piece, sent as separate photos. */
  private burstOf(threadId: string, p: Photo, all: readonly Photo[]): Photo[] {
    const row = all.filter((x) => x.senderId === p.senderId).sort((a, b) => a.at - b.at);
    let [from, to] = [row.indexOf(p), row.indexOf(p)];
    // A photo with words of its own, after Vinh spoke, is the next piece: "bài này nữa" is not another page of the one before.
    const spoke = (this.lines.get(threadId) ?? []).filter((l) => l.mine).map((l) => l.at.getTime());
    const together = (a: Photo | undefined, b: Photo | undefined): boolean =>
      a !== undefined && b !== undefined && b.at - a.at <= BURST_MS && !(b.words && spoke.some((t) => t >= a.at && t <= b.at));
    while (together(row[from - 1], row[from])) from--;
    while (together(row[to], row[to + 1])) to++;
    return row.slice(from, to + 1);
  }

  /** The photos or files it replies to, with those sent in a row with them; as the channel repeats them when memory has them no longer. */
  private quotedPiece(e: IncomingEvent): AttachmentRef[] {
    const all = this.photos.get(e.threadId) ?? [];
    const quoted = all.filter((p) => isQuoted(p, e.quote));
    return quoted.length > 0 ? [...new Set(quoted.flatMap((p) => this.burstOf(e.threadId, p, all)))].flatMap((p) => p.refs) : quotedPhotos(e);
  }

  /** The piece this person, or anybody (`by` undefined), replied to since `since`, when no newer photo of `all` came after that. */
  private pointedAt(e: IncomingEvent, all: readonly Photo[], within: number, by?: string): Photo | undefined {
    const p = this.pointed.get(e.threadId);
    const fits = p !== undefined && (by === undefined || p.senderId === by) && p.at <= e.at.getTime() && e.at.getTime() - p.at <= within && !all.some((x) => x.at > p.at && x.at <= e.at.getTime());
    return fits ? p : undefined;
  }

  /** The last piece anybody showed in the thread or replied to, for a colleague who sent none himself and quotes none. */
  private lastPiece(e: IncomingEvent, all: readonly Photo[], within: number): Photo[] {
    const pointed = this.pointedAt(e, all, within);
    if (pointed !== undefined) return [pointed];
    const last = all.filter((p) => p.at <= e.at.getTime() && e.at.getTime() - p.at <= within).sort((a, b) => a.at - b.at).at(-1);
    return last === undefined ? [] : this.burstOf(e.threadId, last, all);
  }

  /**
   * The photos this message is about: the ones it quotes, else its own and the same person's of the last 10 minutes (newest kept) that he has
   * not answered yet. `others`: with none of these, the last piece somebody else showed within the hour. `before`: those he has answered. A turn
   * that sees a photo costs many times what one of words does, so they do not go along with everything that is written after them.
   */
  photosFor(e: IncomingEvent, others = false): { photos: AttachmentRef[]; before: AttachmentRef[] } {
    const all = this.photos.get(e.threadId) ?? [];
    const refs = (of: readonly Photo[]): AttachmentRef[] => [...new Set([...of].sort((a, b) => a.at - b.at).flatMap((p) => p.refs))].slice(-MAX_PHOTOS);
    const quoted = all.filter((p) => isQuoted(p, e.quote));
    if (quoted.length > 0) return { photos: refs(quoted), before: [] };
    const old = quotedPhotos(e);
    if (old.length > 0) return { photos: old, before: [] };
    const own = all.filter((p) => p.senderId === e.senderId && Math.abs(e.at.getTime() - p.at) <= PHOTO_WINDOW_MS);
    const near = others && own.every((p) => p.answered) ? [...new Set([...own, ...this.lastPiece(e, all, LAST_SHOWN_MS)])] : own;
    return { photos: refs(near.filter((p) => !p.answered)), before: refs(near.filter((p) => p.answered)) };
  }

  /** The people of this thread have had his answer to these photos. */
  answered(threadId: string, refs: readonly AttachmentRef[]): void {
    for (const p of [this.pointed.get(threadId) ?? [], this.photos.get(threadId) ?? []].flat()) if (p.refs.some((r) => refs.includes(r))) p.answered = true;
  }

  /**
   * The one piece of work this message asks to have done: the photo it quotes with those sent in a row with it, else the last ones
   * this person sent in a row or replied to (a piece sent earlier is not mixed in), else the last piece anybody showed. At most `max`, oldest first.
   * `his`: it replies to something he sent. A picture there is no piece of work, or what he drew on it is read as the student's: only photos
   * this person sent after it are.
   */
  pieceFor(e: IncomingEvent, max: number, his = false): AttachmentRef[] {
    const all = this.photos.get(e.threadId) ?? [];
    const old = quotedPhotos(e);
    if ((old.length > 0 && !his) || all.some((p) => isQuoted(p, e.quote))) return this.quotedPiece(e).slice(0, max);
    const since = old.length > 0 ? (e.quote?.at?.getTime() ?? 0) : 0;
    const own = all.filter((p) => p.senderId === e.senderId && p.at >= since && Math.abs(e.at.getTime() - p.at) <= PHOTO_WINDOW_MS).sort((a, b) => a.at - b.at);
    const last = own.at(-1);
    const pointed = old.length > 0 ? undefined : this.pointedAt(e, all, LAST_PIECE_MS, e.senderId);
    const piece = pointed !== undefined ? [pointed] : last !== undefined ? this.burstOf(e.threadId, last, own) : old.length > 0 ? [] : this.lastPiece(e, all, LAST_PIECE_MS);
    return piece.flatMap((p) => p.refs).slice(0, max);
  }

  /**
   * The thread's last messages, oldest first: the archive's rows (where the text was stored) and what memory holds
   * besides, which also knows of the photos sent with the words. `except`: the message being answered.
   */
  history(threadId: string, archived: ArchivedMessage[], except: string): Line[] {
    const remembered = this.lines.get(threadId) ?? [];
    const heard = new Map(remembered.filter((l) => !l.mine).map((l) => [l.msgId, l.text]));
    const stored: Line[] = archived.filter((m) => m.kind === "message" && m.text !== null && m.text !== "").map((m) => ({
      at: m.at, msgId: m.msgId, ...(m.direction === "in" ? { senderId: m.senderId } : {}),
      senderName: m.direction === "self" ? "tài khoản Linglot, người của trung tâm gõ tay" : m.senderName, text: heard.get(m.msgId) ?? m.text ?? "", mine: m.direction === "out",
    }));
    const ids = new Set(stored.map((l) => l.msgId));
    const said = new Set(stored.filter((l) => l.mine).map((l) => l.text.trim()));
    const extra = remembered.filter((l) => (l.mine ? !said.has(l.text.trim()) : !ids.has(l.msgId)));
    return [...stored, ...extra].filter((l) => l.msgId !== except).sort((a, b) => a.at.getTime() - b.at.getTime()).slice(-HISTORY_LINES);
  }
}
