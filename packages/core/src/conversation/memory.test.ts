import { describe, expect, it } from "vitest";
import type { IncomingEvent } from "../channel/channel.js";
import { ThreadMemory } from "./memory.js";

const T0 = Date.UTC(2026, 11, 23, 1, 0, 0);
const at = (s: number): Date => new Date(T0 + s * 1000);
const photo = (n: number, s: number, text = ""): IncomingEvent =>
  ({ kind: "message", threadId: "g", threadKind: "group", senderId: "co", senderName: "Cô", msgId: `m${n}`, text, at: at(s), attachments: [{ kind: "photo", refId: `p${n}`, url: "" }], ref: { msgId: `m${n}`, cliMsgId: `c${n}` } }) as unknown as IncomingEvent;
const vinh = (m: ThreadMemory, s: number): void => m.add("g", { at: at(s), msgId: `v${s}`, senderName: "Vinh", text: "Em chấm xong rồi ạ", mine: true });
const piece = (m: ThreadMemory, e: IncomingEvent): string[] => m.pieceFor(e, 10).map((r) => r.refId);

describe("the piece of work a message is about", () => {
  it("photos sent in a row are one piece, also when Vinh said something in between", () => {
    const m = new ThreadMemory();
    m.hear(photo(1, 0, "chấm bài này nhé"));
    vinh(m, 5);
    m.hear(photo(2, 10));
    expect(piece(m, photo(2, 10))).toEqual(["p1", "p2"]);
  });

  it("a photo with its own words after his answer is the next piece, not another page of the last one", () => {
    const m = new ThreadMemory();
    m.hear(photo(1, 0, "chấm bài này cho An"));
    vinh(m, 0);
    m.hear(photo(2, 60, "bài này nữa, của Bình"));
    m.hear(photo(3, 65));
    expect(piece(m, photo(3, 65))).toEqual(["p2", "p3"]);
  });

  it("a file behind a link is a piece like one that was sent, also when a message replies to it", () => {
    const m = new ThreadMemory();
    const scan = "https://link.camscanner.com/sl/made-up";
    const says = (n: number, s: number, more: Partial<IncomingEvent>): IncomingEvent => ({ ...photo(n, s), attachments: [], ...more });
    const sent = says(1, 0, { text: `Bài của An nhé ${scan}` });
    m.hear(sent);
    expect(piece(m, says(2, 30, { text: "chấm giúp chị" }))).toEqual(["link:m1:1"]);
    const reply = says(3, 60, { text: "chấm giúp chị", quote: { msgId: "m1", senderId: "co", text: sent.text ?? "", attachments: [] } });
    expect(piece(new ThreadMemory(), reply)).toEqual(["link:m1:1"]);
    // A web page is nothing he opens.
    expect(piece(new ThreadMemory(), says(4, 90, { text: "xem https://example.test/bai nhé" }))).toEqual([]);
  });

  it("a picture of his own that a message replies to is no piece: only what they sent after it is", () => {
    const m = new ThreadMemory();
    m.hear(photo(1, 0));
    const reply = (s: number, attachments: unknown[]): IncomingEvent => ({ ...photo(9, s), attachments: [], quote: { msgId: "v60", senderId: "vinh", at: at(60), attachments } as unknown as NonNullable<IncomingEvent["quote"]> });
    const [red, his] = [[{ kind: "photo", refId: "red", url: "" }], (e: IncomingEvent): string[] => m.pieceFor(e, 10, true).map((r) => r.refId)];
    expect(his(reply(90, red))).toEqual([]);
    // The photo was there before the picture with his marks; a reply to his words alone goes back to it.
    expect(his(reply(90, []))).toEqual(["p1"]);
    m.hear(photo(2, 120));
    expect(his(reply(130, red))).toEqual(["p2"]);
    // Typed by a person on the account: a photo like anybody's.
    expect(piece(m, reply(90, red))).toEqual(["red"]);
  });

  it("a picture they replied to stays what they speak of, also one from before a restart, until somebody shows another; never one of his", () => {
    const m = new ThreadMemory();
    const says = (s: number, more: Partial<IncomingEvent> = {}): IncomingEvent => ({ ...photo(9, s), attachments: [], ...more });
    const reply = (s: number, senderId: string, refId: string): IncomingEvent =>
      says(s, { quote: { msgId: "old", senderId, at: at(-9000), attachments: [{ kind: "photo", refId, url: "" }] } as unknown as NonNullable<IncomingEvent["quote"]> });
    m.hear(photo(1, 0));
    const about = reply(60, "khac", "list");
    m.hear(about, "vinh");
    expect([piece(m, about), piece(m, says(90)), piece(m, says(90, { senderId: "khac" }))]).toEqual([["list"], ["list"], ["list"]]);
    m.answered("g", m.photosFor(about).photos);
    expect(m.photosFor(says(20 * 60), true)).toMatchObject({ photos: [], before: [{ refId: "list" }] });
    m.hear(photo(2, 300));
    expect(piece(m, says(310))).toEqual(["p2"]);
    m.hear(reply(320, "vinh", "red"), "vinh");
    expect(piece(m, says(330))).toEqual(["p2"]);
  });

  it("a colleague's question is about what somebody else showed for an hour; a piece to mark is found for longer", () => {
    const m = new ThreadMemory();
    m.hear(photo(1, 0));
    const asks = (s: number): IncomingEvent => ({ ...photo(9, s), senderId: "khac", attachments: [] });
    const seen = (s: number): string[] => m.photosFor(asks(s), true).photos.map((r) => r.refId);
    expect(seen(50 * 60)).toEqual(["p1"]);
    expect(seen(70 * 60)).toEqual([]);
    expect(piece(m, asks(70 * 60))).toEqual(["p1"]);
  });

  it("a photo he has answered stays behind when they write on; a quote brings it back, and one nobody had an answer to goes along", () => {
    const m = new ThreadMemory();
    const says = (s: number, more: Partial<IncomingEvent> = {}): IncomingEvent => ({ ...photo(9, s), attachments: [], ...more });
    const seen = (e: IncomingEvent, others = false): string[][] => {
      const p = m.photosFor(e, others);
      return [p.photos.map((r) => r.refId), p.before.map((r) => r.refId)];
    };
    m.hear(photo(1, 0));
    expect(seen(says(60))).toEqual([["p1"], []]);
    m.answered("g", m.photosFor(says(60)).photos);
    expect(seen(says(90))).toEqual([[], ["p1"]]);
    m.hear(photo(2, 300));
    expect(seen(says(310))).toEqual([["p2"], ["p1"]]);
    expect(seen(says(320, { quote: { msgId: "m1", senderId: "co", attachments: [] } as unknown as NonNullable<IncomingEvent["quote"]> }))).toEqual([["p1"], []]);
    // Somebody else who asks about what was shown last: the same.
    m.answered("g", m.photosFor(says(310)).photos);
    expect(seen(says(330, { senderId: "khac" }), true)).toEqual([[], ["p2"]]);
    expect(seen(says(20 * 60))).toEqual([[], []]);
  });

  it("words sent with a photo are read with it, also where the archive kept the words alone", () => {
    const m = new ThreadMemory();
    m.hear(photo(1, 0, "bài của An đây"));
    const stored = { msgId: "m1", threadId: "g", kind: "message", direction: "in", senderId: "co", senderName: "Cô", text: "bài của An đây", at: at(0) } as unknown as Parameters<ThreadMemory["history"]>[1][number];
    expect(m.history("g", [stored], "x").map((l) => l.text)).toEqual(["bài của An đây [1 ảnh]"]);
  });
});
