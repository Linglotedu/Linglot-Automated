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
});
